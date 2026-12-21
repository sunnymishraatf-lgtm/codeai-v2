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
    "follow id "*) FID=$(echo "$Q" | awk '{print $3}'); echo "Follow ID set to $FID"; curl -s -G "${base}/api" --data-urlencode "q=history" --data-urlencode "follow=$FID"; echo; continue ;;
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
  if ($q -match "^follow id (.+)$") { $fid = $matches[1].Trim(); Write-Host "Follow ID set to $fid"; $hurl = "${base}/api?q=history&follow=" + $fid; (Invoke-WebRequest -UseBasicParsing $hurl).Content; Write-Host ""; continue }
  $url = "${base}/api?q=" + [uri]::EscapeDataString($q) + "&follow=" + $fid
  (Invoke-WebRequest -UseBasicParsing $url).Content
  Write-Host ""
}
`;
  res.type("text/plain").send(script);
});

app.get("/ask.bat", (req, res) => {
  const base = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
  const lines = [
    "@echo off",
    "set FID=1",
    "echo Question likho, band karne ke liye exit",
    ":loop",
    'set "Q="',
    'set /p Q="> "',
    'if "%Q%"=="" goto loop',
    'if /i "%Q%"=="exit" goto :eof',
    "set ISFID=",
    'for /f "tokens=1,2,3" %%a in ("%Q%") do if /i "%%a %%b"=="follow id" (set FID=%%c & set ISFID=1)',
    "if defined ISFID (",
    "  echo Follow ID set to %FID%",
    '  curl -s -G "' + "${base}" + '/api" --data-urlencode "q=history" --data-urlencode "follow=%FID%"',
    "  echo.",
    "  goto loop",
    ")",
    'curl -s -G "' + "${base}" + '/api" --data-urlencode "q=%Q%" --data-urlencode "follow=%FID%"',
    "echo.",
    "goto loop",
    "",
  ];
  res.type("text/plain").send(lines.join("\r\n"));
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
  const base = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
  res.type("text/plain").send(`Ye list terminal me dekhne ke liye:
Linux/Mac: curl -s ${base}
Windows PowerShell/CMD: curl.exe -s ${base}
Windows par curl ki jagah curl.exe likho, warna ghich-pich aayegi.

1. Code chahiye:
curl "${base}/api?q=ppwc+fork+race+condition"
Words ko + se jodo. dpos ya ppwc likhne se lab format aayega.
Code na manga ho to seedha answer aayega. code/program/write likho tabhi code.

2. File download:
curl -OJ "${base}/api?q=ppwc+fork+race+condition&download=1"

3. Explanation (definition, difference, observation, numerical, CNC CLI):
curl "${base}/api?q=race+condition&explain=1"

4. Follow ID (pichla yaad rahega, dost ke saath share bhi hoga):
curl "${base}/api?q=race+condition&explain=1&follow=200"
Bina ID ke ID 1 rahegi. Apni ID khud set kar sakte ho.

5. History (saari follow ID, question + solution):
curl "${base}/api?q=history"

6. Last question (kisi ne bhi pucha ho):
curl "${base}/api?q=last"

7. Server jagaye rakho:
curl "${base}/api?q=awake+2"
2 ghante jaga rahega, phir khud off ho jayega.

8. Usage (kitna use hua, kitna baki):
curl "${base}/api?q=usage"

CodeAI v2 - saare feature
Made by S.Mishra
Contact owner to activate this.
Activate karne ke liye password dalo:
curl "${base}/api?q=unlock+PASSWORD+2"
PASSWORD ki jagah apna password, 2 ki jagah kitne ghante.

9. Terminal chat (space ke saath question likho):
Linux: curl -s ${base}/ask.sh | bash
Mac: curl -s ${base}/ask.sh | bash
Windows PowerShell: irm ${base}/ask.ps1 | iex
Windows CMD: curl -s ${base}/ask.bat -o ask.bat && ask.bat
VS Code terminal: upar wala hi command chalega, Windows me PowerShell wala, Linux/Mac me curl wala.
Chat me follow id 200 likhne se ID badal jayegi. Band karne ke liye exit.
`);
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
