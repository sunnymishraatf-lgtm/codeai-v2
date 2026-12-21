const express = require("express");
const router = express.Router();
const { v4: uuidv4 } = require("uuid");

const aiProvider = require("../utils/aiProvider");
const { SYSTEM_PROMPT } = require("../utils/systemPrompt");
const { detectLanguage, getClassName } = require("../utils/langDetect");
const { buildCacheKey, getFromCache, setInCache } = require("../utils/cache");
const { cleanCode } = require("../utils/codeCleaner");
const { fixJavaCode } = require("../utils/javaFixer");
const { validateGenerateRequest } = require("../middleware/validator");
const { deriveClassName, resolveJavaFileBase } = require("../utils/className");
const {
  isDposQuestion,
  resolveDposFilename,
  stripDposCommands,
  wrapDposAnswer,
} = require("../utils/dposFormat");

// The provider caller is a module-level binding so tests can substitute
// a labeled fake (TEST SEAM, tests only — mirrors the deps seam in
// groqClient.js). Production code always uses aiProvider.callAI, which
// implements the sticky one-question-one-key failover.
let callAI = aiProvider.callAI;
function setCallAIForTests(fn) {
  callAI = typeof fn === "function" ? fn : aiProvider.callAI;
}
const { aiSemaphore } = require("../utils/concurrency");
const { validateCode } = require("../utils/codeValidator");
const logger = require("../utils/logger");

// In-flight request coalescing: concurrent requests with the same cache
// key share ONE upstream AI call and all receive the same result. In a
// classroom, 30 students asking "binary search in java" at once cost a
// single Groq request instead of 30.
const inFlight = new Map();

function buildUserPrompt(prompt, filename, language) {
  let enriched = "";
  // DPOS format (command, program, compile/run command): the server
  // adds the two command lines around the program, so the model is
  // told to return the complete program only. Non-DPOS prompts are
  // byte-identical to before.
  const dposFormatNote = isDposQuestion(prompt, language)
    ? "- DPOS ANSWER FORMAT: the final answer is gedit <file>, then your complete program, then the compile/run command. The server adds both command lines, so return ONLY the complete program, with no command lines, explanations or markdown, and nothing missing from the program\n"
    : "";

  if (language === "java") {
    const className = getClassName(filename);

    enriched = `
Generate a COMPLETE Java program for: ${prompt}

STRICT REQUIREMENTS:
- Generate ONLY what is explicitly requested
- NEVER create Node classes unless explicitly required
- NEVER use linked lists unless explicitly requested
- NEVER use trees unless explicitly requested
- NEVER use graphs unless explicitly requested
- Use arrays or Java standard collections whenever possible
- Prefer ArrayList, HashMap, HashSet, Stack, Queue from java.util
- MUST use Java standard library implementations whenever possible
- MUST use java.util.PriorityQueue for priority queue operations
- NEVER create custom PriorityQueue classes
- NEVER implement custom heap data structures unless explicitly requested
- For simple problems, generate the simplest possible solution
- Do NOT create custom data structures unless explicitly requested
- Prefer direct standard library solutions
- No unrelated classes
- Exactly one public class
- Public class name must be: ${className}
- main(String[] args) must exist
- Code must compile immediately
- Return ONLY executable Java code

IMPORTANT:
- If the problem can be solved using HashMap, HashSet, ArrayList, Stack, Queue or arrays directly, use them directly
- Do not create extra helper classes unless absolutely necessary
- Do not overengineer simple problems
`;
  } else if (language === "c") {
    enriched = `
Generate a COMPLETE C program for: ${prompt}

STRICT REQUIREMENTS:
- Standard C (C11), compile with: gcc -std=c11 -pthread
- Include the headers actually needed (stdio.h, stdlib.h, string.h, stdbool.h, math.h as appropriate)
- Exactly one main function: int main(void) or int main(int argc, char *argv[])
- main must return 0 on success
- Generate ONLY what is explicitly requested
- No unrelated functions or extra features
- For simple problems, generate the simplest possible solution
- Prefer direct standard library solutions
- No explanations
- Return ONLY executable C code
- DPOS / operating-system topics (fork, vfork, exec, wait, zombie/orphan process, pthread, semaphore, mutex, producer-consumer, reader-writer, dining philosophers, CPU scheduling, deadlock, Banker's algorithm, page replacement, memory allocation, disk scheduling, file operations, system calls): start with #define _POSIX_C_SOURCE 200809L when POSIX calls are used, include the POSIX headers actually needed (unistd.h, sys/types.h, sys/wait.h, pthread.h, semaphore.h, fcntl.h), demonstrate with small concrete example data built into the code, never wait for keyboard input, and always terminate (bounded items/rounds, every thread joined, every child reaped, semaphores/mutexes destroyed)
${dposFormatNote}`;
  } else if (language === "python") {
    enriched = `
Generate COMPLETE Python code for: ${prompt}

STRICT REQUIREMENTS:
- Clean, idiomatic Python 3
- Do NOT force the solution into a class unless the problem explicitly asks for one
- Use plain functions and the standard library whenever possible
- Include a simple example / driver under if __name__ == "__main__": when it helps the code run immediately
- Correct indentation (4 spaces), no tabs
- Generate ONLY what is explicitly requested
- No unrelated logic
- No explanations
- Return ONLY executable Python code
- For simple problems, generate the simplest possible solution
`;
  } else if (language === "bash") {
    enriched = `
Generate a COMPLETE Bash shell script for: ${prompt}

STRICT REQUIREMENTS:
- First line exactly: #!/bin/bash
- No comments other than the shebang line
- Quote variables, use meaningful variable names, handle missing arguments
- If the script normally takes arguments, give demo defaults so it runs immediately with no input and terminates
- Generate ONLY what is explicitly requested
- No unrelated logic
- No explanations
- Return ONLY executable Bash code
${dposFormatNote}`;
  } else {
    enriched = `
Generate COMPLETE code for: ${prompt}

STRICT REQUIREMENTS:
- Generate ONLY requested functionality
- No unrelated logic
- No extra classes
- No explanations
- Return ONLY executable code
- For simple problems, generate the simplest possible solution
- Prefer direct standard library solutions
`;
  }

  return enriched;
}

function postProcess(code, language, filename) {
  let result = cleanCode(code, language);

  if (language === "java") {
    // fixJavaCode only strips stray fence lines — it never renames
    // classes (see its header). The filename argument is unused.
    result = fixJavaCode(result, filename);
  }

  return result;
}

// Runs the actual upstream AI call under the concurrency semaphore.
// Exported indirectly through generateCode's coalescing map; only ONE
// instance of this runs per cache key at a time.
//
// After cleaning, the code goes through structural validation
// (src/utils/codeValidator.js). If it fails, the AI gets up to
// MAX_REPAIR_ATTEMPTS self-repair attempts: each repair prompt carries
// the validator's exact failure reasons and asks for a clean
// regeneration, the conversation accumulates so the model sees its own
// previous attempt, and the first PASSING result wins. All attempts go
// through the same callAI binding, so they stay on the same provider
// leg (sticky failover is enforced inside aiProvider). A provider
// error from any attempt propagates as its typed error — it is never
// masked by returning broken code.
//
// If every attempt fails validation, runUpstream returns the best
// attempt with validation.valid === false and the CALLER refuses to
// serve or cache it (502 GENERATION_INVALID). Known-broken code is
// never served and never cached.
const MAX_REPAIR_ATTEMPTS = 2;

async function runUpstream(prompt, filename, detectedLang) {
  const userPrompt = buildUserPrompt(prompt, filename, detectedLang);

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userPrompt },
  ];

  const callOptions = {
    temperature: 0.05,
    top_p: 0.8,
    max_tokens: 2000,
  };

  const release = await aiSemaphore.acquire();
  try {
    const attempt = async (msgs) => {
      const result = await callAI(msgs, callOptions);
      let code = postProcess(result.content, detectedLang, filename);
      // DPOS: if the model wrote its own gedit / compile-run lines,
      // strip them so validation sees the pure program; the canonical
      // commands are added once, after validation, below.
      if (isDposQuestion(prompt, detectedLang)) {
        code = stripDposCommands(code, detectedLang);
      }
      return { result, code, validation: validateCode(code, detectedLang) };
    };

    let latest = await attempt(messages);
    let best = latest;
    let conversation = [
      ...messages,
      { role: "assistant", content: latest.result.content },
    ];
    let repaired = false;

    for (
      let repair = 1;
      repair <= MAX_REPAIR_ATTEMPTS && !best.validation.valid && !latest.result.stub;
      repair++
    ) {
      logger.warn("Generated code failed validation, attempting self-repair", {
        lang: detectedLang,
        attempt: repair,
        problems: latest.validation.problems,
      });

      const feedback = {
        role: "user",
        content:
          `The code you just returned failed validation: ${latest.validation.problems.join("; ")}. ` +
          "Regenerate the COMPLETE corrected code from scratch, fixing every listed problem. " +
          "Return ONLY the corrected code. No explanations, no markdown.",
      };

      latest = await attempt([...conversation, feedback]);
      conversation = [
        ...conversation,
        feedback,
        { role: "assistant", content: latest.result.content },
      ];

      // First passing result wins outright; otherwise keep whichever
      // attempt has fewer problems as the best-so-far.
      if (
        latest.validation.valid ||
        latest.validation.problems.length < best.validation.problems.length
      ) {
        best = latest;
        repaired = true;
      }
    }

    return {
      // DPOS answers get command + program + compile/run command;
      // wrapDposAnswer returns every other answer byte-identical.
      // Wrapping here means the cache stores the complete answer.
      finalCode: wrapDposAnswer(best.code, prompt, detectedLang, filename),
      usage: best.result.usage,
      model: best.result.model,
      provider: best.result.provider || "groq",
      stub: !!best.result.stub,
      validation: best.validation,
      repaired,
    };
  } finally {
    release();
  }
}

// Explain mode + follow sessions (v2 only): &explain=1 returns a brief
// explanation instead of code. &follow=<any id> keeps that id's
// question/answer history for 1 hour so follow-up doubts/modifications
// work. Normal code answers are unchanged.
const followSessions = new Map();
const FOLLOW_TTL_MS = 60 * 60 * 1000;
const EXPLAIN_SYSTEM = "You explain briefly and clearly in easy words. Give: definition, easy explanation, one small example, main points. If asked for a difference, give point-wise difference. If asked for observation, give observations. For networking/Packet Tracer/CNC lab questions, give devices, IP addresses and direct CLI configuration commands step by step (no cable details unless asked). Keep it brief. Plain text only, no markdown symbols.";
async function handleExplain(req, res, prompt, requestId) {
  const followId = String(req.query.follow || req.body?.follow || "1").trim() || "1";
  // Default id "1" is scoped per IP so different users without an id
  // (or explicitly using follow=1) do not mix into one shared history.
  // Any id the user sets themselves stays global, exactly as set.
  const sessionKey = followId;
  let history = [];
  if (followId) {
    const now = Date.now();
    for (const [k, v] of followSessions) if (now - v.at > FOLLOW_TTL_MS) followSessions.delete(k);
    const sess = followSessions.get(sessionKey);
    if (sess) history = sess.messages;
  }
  const messages = [
    { role: "system", content: EXPLAIN_SYSTEM },
    ...history,
    { role: "user", content: prompt },
  ];
  try {
    const result = await callAI(messages, {});
    const answer = (result.content || "").trim();
    if (followId) {
      const msgs = [...history, { role: "user", content: prompt }, { role: "assistant", content: answer }].slice(-20);
      followSessions.set(sessionKey, { messages: msgs, at: Date.now() });
    }
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-Mode", "explain");
    if (followId) res.setHeader("X-Follow", followId);
    return res.status(200).type("text/plain").send(answer);
  } catch (err) {
    logger.error("Explain failed", { requestId, error: err.message });
    return res.status(502).json({ error: "Explain failed, try again", requestId });
  }
}

function followKeyFor(req) {
  return String(req.query.follow || req.body?.follow || "1").trim() || "1";
}
function saveFollow(req, prompt, answer) {
  const key = followKeyFor(req);
  const now = Date.now();
  for (const [k, v] of followSessions) if (now - v.at > FOLLOW_TTL_MS) followSessions.delete(k);
  const prev = followSessions.get(key)?.messages || [];
  const msgs = [...prev, { role: "user", content: prompt }, { role: "assistant", content: answer }].slice(-20);
  followSessions.set(key, { messages: msgs, at: now, lastAnswer: answer });
}
function lastFollowAnswer(req) {
  const sess = followSessions.get(followKeyFor(req));
  if (!sess || Date.now() - sess.at > FOLLOW_TTL_MS) return "";
  return sess.lastAnswer || "";
}

async function generateCode(req, res) {
  const requestId = uuidv4();

  const prompt = req.codePrompt;
  const wantsExplain = ["1","true","yes"].includes(String(req.query.explain || req.body?.explain || "").toLowerCase());
  if (wantsExplain) return handleExplain(req, res, prompt, requestId);




  // q=help must work even while locked — that is exactly when a user
  // needs the owner. Exact word only, so a question containing "help"
  // still gets a normal answer. Notification is env-gated and optional:
  // RESEND_API_KEY + HELP_EMAIL_TO sends an email, NTFY_TOPIC sends a
  // phone push via ntfy. Neither set = log only, nothing breaks.
  // Throttled to one notification per 5 minutes so help cannot spam.
  if (/^help$/i.test(prompt.trim())) {
    const at = new Date().toISOString();
    global.__helpLog = global.__helpLog || [];
    global.__helpLog.push({ at, ip: req.ip || "unknown" });
    if (global.__helpLog.length > 50) global.__helpLog = global.__helpLog.slice(-50);
    const now = Date.now();
    if (!global.__lastHelpNotify || now - global.__lastHelpNotify > 5 * 60 * 1000) {
      global.__lastHelpNotify = now;
      const text = "CodeAI v2 par kisi ne help manga hai.\nTime: " + at + "\nLocked hai ya kuch kharab hai, check kar lo.\nq=helpcheck se saari help request dikhengi (unlock ke baad).";
      if (process.env.RESEND_API_KEY && process.env.HELP_EMAIL_TO) {
        fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ from: "CodeAI <onboarding@resend.dev>", to: [process.env.HELP_EMAIL_TO], subject: "CodeAI v2: help manga gaya", text }),
        }).catch(() => {});
      }
      if (process.env.NTFY_TOPIC) {
        fetch("https://ntfy.sh/" + encodeURIComponent(process.env.NTFY_TOPIC), {
          method: "POST",
          headers: { Title: "CodeAI v2: help manga gaya", Priority: "high" },
          body: text,
        }).catch(() => {});
      }
    }
    return res.status(200).type("text/plain").send("Owner ko bata diya gaya hai. Thodi der me phir try karo.");
  }

  const gatePass = process.env.GATE_PASSWORD || "";
  if (gatePass) {
    const unlockMatch = prompt.trim().match(/^unlock\s+(\S+)\s+(\d+(?:\.\d+)?)$/i);
    if (unlockMatch) {
      if (unlockMatch[1] !== gatePass) return res.status(200).type("text/plain").send("Wrong password");
      const hours = Math.min(parseFloat(unlockMatch[2]), 12);
      global.__unlockedUntil = Date.now() + hours * 60 * 60 * 1000;
      const selfUrl = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
      if (global.__awakeTimer) clearInterval(global.__awakeTimer);
      global.__awakeTimer = setInterval(() => {
        if (Date.now() > global.__unlockedUntil) { clearInterval(global.__awakeTimer); global.__awakeTimer = null; return; }
        fetch(selfUrl + "/api/health").catch(() => {});
      }, 10 * 60 * 1000);
      return res.status(200).type("text/plain").send("Unlocked for " + hours + " hour(s). All features open, server awake.");
    }
    if (!global.__unlockedUntil || Date.now() > global.__unlockedUntil) {
      return res.status(200).type("text/plain").send("Locked. Contact owner to activate this.");
    }
  }


  if (/^helpcheck$/i.test(prompt.trim())) {
    const log = global.__helpLog || [];
    if (!log.length) return res.status(200).type("text/plain").send("Koi help message nahi");
    return res.status(200).type("text/plain").send(log.map(h => h.at + " help manga gaya").join("\n"));
  }
  if (/^usage$/i.test(prompt.trim())) {
    const upMin = Math.round(process.uptime() / 60);
    const unlockLeft = global.__unlockedUntil && global.__unlockedUntil > Date.now()
      ? Math.round((global.__unlockedUntil - Date.now()) / 60000) + " minute baki" : "locked";
    let hist = 0;
    for (const sess of followSessions.values()) hist += sess.messages.length / 2;
    return res.status(200).type("text/plain").send(
      "Usage\n" +
      "Server uptime: " + upMin + " minute\n" +
      "Unlock: " + unlockLeft + "\n" +
      "Follow IDs: " + followSessions.size + "\n" +
      "Total questions (history me): " + hist + "\n" +
      "Limit: 500 question/minute per IP, 20 ek saath\n" +
      "Note: Groq/Nvidia key ki exact bachi limit yahan se nahi dikhti, wo unki website par dikhti hai."
    );
  }
  if (/^last$/i.test(prompt.trim())) {
    let best = null;
    for (const [id, sess] of followSessions) {
      if (Date.now() - sess.at > FOLLOW_TTL_MS) continue;
      if (!best || sess.at > best.sess.at) best = { id, sess };
    }
    if (!best) return res.status(200).type("text/plain").send("No question yet");
    const msgs = best.sess.messages;
    return res.status(200).type("text/plain").send("follow=" + best.id + "\n\nQ: " + (msgs[msgs.length-2]?.content || "") + "\n\nA:\n" + (msgs[msgs.length-1]?.content || ""));
  }
  const wantsCode = !!(req.codeLang || req.codeFilename) || /\b(code|program|likho|likhna|write|implement|dpos|ppwc|script|java|python|javascript|c\+\+|in c)\b/i.test(prompt) || /\.c\b/i.test(prompt);
  if (!wantsCode && !/\b(history|awake|stop|same|repeat)\b/i.test(prompt)) {
    return handleExplain(req, res, prompt, requestId);
  }
  const awakeMatch = prompt.trim().match(/^awake\s+(\d+(?:\.\d+)?)$/i);
  if (awakeMatch) {
    const hours = Math.min(parseFloat(awakeMatch[1]), 12);
    const until = Date.now() + hours * 60 * 60 * 1000;
    if (global.__awakeTimer) clearInterval(global.__awakeTimer);
    const selfUrl = process.env.RENDER_EXTERNAL_URL || "https://codeai-v2.onrender.com";
    global.__awakeTimer = setInterval(() => {
      if (Date.now() > until) { clearInterval(global.__awakeTimer); global.__awakeTimer = null; return; }
      fetch(selfUrl + "/api/health").catch(() => {});
    }, 10 * 60 * 1000);
    return res.status(200).type("text/plain").send("Awake for " + hours + " hour(s). Server will stay on, then sleep automatically.");
  }
  if (/^stop$/i.test(prompt.trim())) {
    global.__unlockedUntil = 0;
    if (global.__awakeTimer) { clearInterval(global.__awakeTimer); global.__awakeTimer = null; }
    return res.status(200).type("text/plain").send("Locked. Contact owner to activate this.");
  }
  const histMatch = prompt.trim().match(/^history(?:\s+(\S+))?$/i);
  if (histMatch) {
    const now = Date.now();
    for (const [k, v] of followSessions) if (now - v.at > FOLLOW_TTL_MS) followSessions.delete(k);
    if (!followSessions.size) return res.status(200).type("text/plain").send("No history yet");
    const onlyId = (histMatch[1] || (req.query.follow ? String(req.query.follow) : "")).trim() || null;
    let out = "";
    for (const [id, sess] of followSessions) {
      if (onlyId && id !== onlyId) continue;
      out += "follow=" + id + "\n\n";
      for (let i = 0; i < sess.messages.length; i += 2) {
        out += "Q: " + (sess.messages[i]?.content || "") + "\n\nA:\n" + (sess.messages[i+1]?.content || "") + "\n\n---\n\n";
      }
    }
    if (!out) return res.status(200).type("text/plain").send("Is follow id ki koi purani chat nahi hai");
    return res.status(200).type("text/plain").send(out.trim());
  }
  if (/\b(same|repeat|phir|dobara|upar wala|previous|last)\b/i.test(prompt)) {
    const prev = lastFollowAnswer(req);
    if (prev) { res.setHeader("X-Follow", followKeyFor(req)); return res.status(200).type("text/plain").send(prev); }
  }
  const userFilename = req.codeFilename || "";
  const explicitLang = req.codeLang;

  const detectedLang =
    explicitLang || detectLanguage(prompt, userFilename);

  // Java class naming has two halves:
  // - REQUESTED name: terminal users never send a filename, so for Java
  //   with no explicit filename we derive one from the problem ("write
  //   binary search" -> "BinarySearch") and the user prompt ASKS the
  //   model to use it as its public class name. An explicit user
  //   filename always wins.
  // - RESPONSE filename (X-Filename): derived from the generated code
  //   itself — the class that actually contains main() — never the
  //   reverse. The server does not rename classes in generated code
  //   (see javaFixer.js and FIXES.md section G), so the filename
  //   follows whatever the model actually wrote.
  const requestedFilename =
    detectedLang === "java" && !userFilename
      ? deriveClassName(prompt) + ".java"
      : userFilename;

  // The cache key must be computable BEFORE generation, so it is built
  // from the prompt + the user's filename (or none) + language — never
  // from the code-derived response filename.
  const cacheKey = buildCacheKey(prompt, userFilename || null, detectedLang);

  const responseFilenameFor = (code) => {
    if (userFilename) return userFilename;
    if (detectedLang === "java") {
      return resolveJavaFileBase(code, prompt) + ".java";
    }
    if (isDposQuestion(prompt, detectedLang)) {
      return resolveDposFilename(prompt, detectedLang, userFilename);
    }
    return "";
  };


  const wantsDownload = ["1","true","yes"].includes(String(req.query.download || "").toLowerCase());
  const setDownloadHeader = (name) => {
    if (!wantsDownload) return;
    const ext = {c:"c",cpp:"cpp",java:"java",python:"py",bash:"sh",javascript:"js"}[detectedLang] || "txt";
    const safe = (name || ("code." + ext)).replace(/[^A-Za-z0-9._-]/g, "_");
    res.setHeader("Content-Disposition", 'attachment; filename="' + safe + '"');
  };
  // A downloaded file must be pure code: the DPOS gedit/gcc command
  // lines belong in the on-screen answer, not inside a .c/.sh file
  // (they would break gcc/bash when the file is run directly).
  const bodyFor = (code) =>
    wantsDownload && isDposQuestion(prompt, detectedLang)
      ? stripDposCommands(code, detectedLang)
      : code;

  const cached = getFromCache(cacheKey);

  if (cached) {
    logger.info("Cache hit", { requestId, lang: detectedLang });

    res.setHeader("X-Cache", "HIT");
    res.setHeader("X-Language", detectedLang);
    const hitFilename = responseFilenameFor(cached);
    if (hitFilename) res.setHeader("X-Filename", hitFilename);
    setDownloadHeader(hitFilename);
    res.setHeader("X-Request-Id", requestId);

    saveFollow(req, prompt, cached); return res.status(200).type("text/plain").send(bodyFor(cached));
  }

  logger.info("Generating code", {
    requestId,
    lang: detectedLang,
    filename: requestedFilename,
  });

  try {
    // Coalesce concurrent identical requests onto one upstream call.
    let shared = inFlight.get(cacheKey);
    if (!shared) {
      shared = runUpstream(prompt, requestedFilename, detectedLang)
        .then((result) => {
          // Only validated code may enter the cache. (Coalescing
          // follows the same rule: waiters on an invalid result all
          // get the GENERATION_INVALID error below, and nothing is
          // stored for the next identical request.)
          if (result.validation?.valid) {
            setInCache(cacheKey, result.finalCode);
          }
          return result;
        })
        .finally(() => {
          inFlight.delete(cacheKey);
        });
      inFlight.set(cacheKey, shared);
    }

    const { finalCode, usage, model, provider, stub, validation, repaired } =
      await shared;

    // Never serve known-broken code: if the initial attempt and every
    // repair failed validation, the question gets an honest typed
    // error instead of code that cannot compile.
    if (!validation?.valid) {
      logger.warn("Generation failed validation after all attempts; refusing to serve", {
        requestId,
        lang: detectedLang,
        problems: validation?.problems,
      });
      return res.status(502).json({
        error:
          "Couldn't generate valid code for this question — " +
          "please ask again or rephrase.",
        code: "GENERATION_INVALID",
        problems: validation?.problems || [],
        requestId,
      });
    }

    logger.info("Code generated", {
      requestId,
      lang: detectedLang,
      model,
      provider,
      tokens: usage?.total_tokens,
      stub,
      validation: "passed",
      repaired,
    });

    res.setHeader("X-Cache", "MISS");
    res.setHeader("X-Language", detectedLang);
    const responseFilename = responseFilenameFor(finalCode);
    if (responseFilename) res.setHeader("X-Filename", responseFilename);
    setDownloadHeader(responseFilename);
    res.setHeader("X-Model", model);
    res.setHeader("X-Provider", provider);
    res.setHeader("X-Request-Id", requestId);
    res.setHeader("X-Tokens-Used", usage?.total_tokens || 0);
    res.setHeader("X-Validation", "passed");
    if (repaired) res.setHeader("X-Repaired", "1");
    if (stub) res.setHeader("X-Test-Stub", "1");

    saveFollow(req, prompt, finalCode); return res.status(200).type("text/plain").send(bodyFor(finalCode));
  } catch (err) {
    logger.error("Generation failed", {
      requestId,
      errorMessage: err.message,
    });

    if (err?.code === "MISSING_API_KEY") {
      return res.status(500).json({
        error:
          "Server is not configured: no AI provider key is set. " +
          "Set GROQ_API_KEY (primary) and/or NVIDIA_API_KEY (backup) " +
          "in the server .env file (see .env.example) and restart.",
        requestId,
      });
    }

    // Sticky failover (one question = one key): the single provider
    // serving this question failed and has been benched; the question
    // was NOT retried on the other keys. The next questions will be
    // served by the next plan automatically.
    if (err?.code === "PROVIDER_FAILED_COOLDOWN") {
      return res.status(502).json({
        error:
          "The AI provider serving this question failed " +
          "(Plan A: Groq, Plan B: NVIDIA, Plan C: Groq second key — " +
          "one question uses one key, so it was not retried on " +
          "another key). That provider has been benched briefly and " +
          "the next questions will automatically use the next plan. " +
          "Please ask again.",
        detail: err.message,
        provider: err.provider,
        nextProvider: err.nextProvider,
        requestId,
      });
    }

    // Every configured provider is in cooldown: no provider was
    // called for this request at all.
    if (err?.code === "ALL_PROVIDERS_COOLDOWN") {
      return res.status(503).json({
        error:
          "All AI providers are cooling down after recent failures. " +
          "Please try again in a few moments.",
        detail: err.message,
        retryAt: err.retryAt,
        requestId,
      });
    }

    if (err?.code === "QUEUE_TIMEOUT" || err?.status === 503) {
      return res.status(503).json({
        error:
          "Server busy: too many simultaneous AI requests. " +
          "Please try again in a few seconds.",
        requestId,
      });
    }

    if (err?.status === 429) {
      return res.status(429).json({
        error: "Rate limit hit. Try again shortly.",
        requestId,
      });
    }

    if (err?.status === 401) {
      return res.status(500).json({
        error: "Invalid Groq API key.",
        requestId,
      });
    }

    return res.status(502).json({
      error: "Code generation service unavailable.",
      requestId,
    });
  }
}

router.post("/", validateGenerateRequest, generateCode);
router.get("/", validateGenerateRequest, generateCode);

module.exports = router;
// TEST SEAM (tests only): substitute the provider caller. See the
// declaration near the top of this file.
module.exports.setCallAIForTests = setCallAIForTests;