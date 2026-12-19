require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");

const generateRoute = require("./routes/generate");
const adminRoute = require("./routes/admin");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");
const { apiKeyAuth } = require("./middleware/auth");
const logger = require("./utils/logger");

const app = express();
const PORT = parseInt(process.env.PORT || "3000");

app.set("trust proxy", 1);

app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN || "*",
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Api-Key"],
}));

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

if (process.env.NODE_ENV !== "test") {
  app.use(morgan("combined", {
    stream: { write: (msg) => logger.info(msg.trim()) },
  }));
}

// Rate limits are deliberately HIGH per IP: this app is used by whole
// classrooms where 50+ students share one public IP behind the college
// Wi-Fi NAT, so a low per-IP limit would block the entire class after a
// few questions. Real protection against upstream overload is the AI
// concurrency semaphore + cache + request coalescing (see
// src/utils/concurrency.js and src/routes/generate.js), not starving IPs.
const globalLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || "60000"),
  max: parseInt(process.env.RATE_LIMIT_MAX || "1000"),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please slow down." },
  keyGenerator: (req) =>
    req.headers["x-api-key"] || req.ip || "unknown",
});

const generateLimiter = rateLimit({
  windowMs: 60000,
  max: parseInt(process.env.GENERATE_RATE_LIMIT || "500"),
  message: { error: "Code generation rate limit exceeded. Try again in a minute." },
  keyGenerator: (req) =>
    req.headers["x-api-key"] || req.ip || "unknown",
});


app.get("/ask.sh", (req, res) => {
  const base = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
  const script = `#!/bin/bash
FID=1
echo "Question likho, band karne ke liye exit"
while true; do
  read -p "> " Q < /dev/tty
  [ "$Q" = "exit" ] && break
  [ -z "$Q" ] && continue
  case "$Q" in
    "follow id "*) FID=$(echo "$Q" | awk '{print $3}'); echo "Follow ID set to $FID"; continue ;;
  esac
  curl -s -G "${base}/api" --data-urlencode "q=$Q" --data-urlencode "follow=$FID"
  echo
done
`;
  res.type("text/plain").send(script);
});


app.get("/ask.ps1", (req, res) => {
  const base = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
  const script = `$fid = "1"
Write-Host "Question likho, band karne ke liye exit"
while ($true) {
  $q = Read-Host ">"
  if ($q -eq "exit") { break }
  if (-not $q) { continue }
  if ($q -match "^follow id (.+)$") { $fid = $matches[1].Trim(); Write-Host "Follow ID set to $fid"; continue }
  $url = "${base}/api?q=" + [uri]::EscapeDataString($q) + "&follow=" + $fid
  (Invoke-WebRequest -UseBasicParsing $url).Content
  Write-Host ""
}
`;
  res.type("text/plain").send(script);
});

app.use(globalLimiter);

app.use("/api", adminRoute);
// Terminal-friendly entry point: GET /api?q=...&lang=... returns plain-text
// code, e.g. curl "https://<site>/api?q=write+binary+search&lang=java"
// (mounted after adminRoute so /api/health, /api/stats, /api/cache/flush
// keep working exactly as before).
app.use("/api", generateLimiter, apiKeyAuth, generateRoute);
app.use("/generate", generateLimiter, apiKeyAuth, generateRoute);
app.use("/api/generate", generateLimiter, apiKeyAuth, generateRoute);

app.get("/", (req, res) => {
  res.json({
    name: "CodeAI API",
    version: "1.0.0",
    endpoints: {
      "POST /generate": "Generate code from a prompt",
      "GET /generate?q=...": "Generate code via GET request",
      "GET /api?q=...&lang=...": "Generate code via GET (terminal-friendly, plain-text response)",
      "GET /api/health": "Health check",
      "GET /api/stats": "Server statistics (requires API key)",
      "POST /api/cache/flush": "Flush cache (requires API key)",
    },
    usage: {
      curl_post: 'curl -X POST http://localhost:3000/generate -H "Content-Type: application/json" -d \'{"prompt":"fibonacci in java"}\'',
      curl_get: 'curl "http://localhost:3000/generate?q=binary+search+in+python"',
      curl_api: 'curl "http://localhost:3000/api?q=write+binary+search&lang=java"',
      save_to_file: 'curl -X POST http://localhost:3000/generate -H "Content-Type: application/json" -d \'{"prompt":"dijkstra in python","filename":"dijkstra.py"}\' -o dijkstra.py',
    },
  });
});

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(PORT, () => {
  logger.info(`CodeAI API server started`, {
    port: PORT,
    env: process.env.NODE_ENV || "development",
    model: process.env.MODEL || "openai/gpt-oss-120b",
    groqKeySet: !!process.env.GROQ_API_KEY,
    nvidiaKeySet: !!process.env.NVIDIA_API_KEY,
    groq2KeySet: !!process.env.GROQ_API_KEY_2,
    providerLegOrder:
      "groq (Plan A) -> nvidia (Plan B) -> groq2 (Plan C), sticky failover: one question = one key",
  });
});

process.on("SIGTERM", () => {
  logger.info("SIGTERM received, shutting down gracefully...");
  server.close(() => {
    logger.info("Server closed.");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  logger.info("SIGINT received, shutting down...");
  server.close(() => process.exit(0));
});

module.exports = { app, server };
