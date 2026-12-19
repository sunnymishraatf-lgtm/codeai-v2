process.env.NODE_ENV = "test";
process.env.GROQ_API_KEY = "test-key";
process.env.API_SECRET_KEY = "";

const assert = require("assert");
const { detectLanguage, getClassName } = require("../src/utils/langDetect");
const { buildCacheKey, getFromCache, setInCache, flushCache } = require("../src/utils/cache");
const { cleanCode } = require("../src/utils/codeCleaner");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
    failed++;
  }
}

console.log("\n=== Language Detection Tests ===");
test("detects java from prompt", () => {
  assert.strictEqual(detectLanguage("wap in java to print fibonacci", null), "java");
});
test("detects python from prompt", () => {
  assert.strictEqual(detectLanguage("binary search in python", null), "python");
});
test("detects cpp from prompt", () => {
  assert.strictEqual(detectLanguage("dijkstra in c++", null), "cpp");
});
test("detects java from filename", () => {
  assert.strictEqual(detectLanguage("anything", "Hello.java"), "java");
});
test("detects python from filename", () => {
  assert.strictEqual(detectLanguage("anything", "solution.py"), "python");
});
test("returns auto for unknown", () => {
  assert.strictEqual(detectLanguage("something random", null), "auto");
});
test("getClassName returns Main for null", () => {
  assert.strictEqual(getClassName(null), "Main");
});
test("getClassName strips extension", () => {
  assert.strictEqual(getClassName("hello.java"), "Hello");
});

console.log("\n=== Cache Tests ===");
test("cache miss returns null", () => {
  flushCache();
  const key = buildCacheKey("test prompt", null, "python");
  assert.strictEqual(getFromCache(key), null);
});
test("cache stores and retrieves", () => {
  flushCache();
  const key = buildCacheKey("fib in java", null, "java");
  setInCache(key, "public class Main {}");
  assert.strictEqual(getFromCache(key), "public class Main {}");
});
test("cache keys differ by language", () => {
  const k1 = buildCacheKey("test", null, "java");
  const k2 = buildCacheKey("test", null, "python");
  assert.notStrictEqual(k1, k2);
});
test("cache keys differ by filename", () => {
  const k1 = buildCacheKey("test", "a.java", "java");
  const k2 = buildCacheKey("test", "b.java", "java");
  assert.notStrictEqual(k1, k2);
});

console.log("\n=== Code Cleaner Tests ===");
test("strips triple backtick fences", () => {
  const raw = "```java\npublic class Main {}\n```";
  assert.strictEqual(cleanCode(raw), "public class Main {}");
});
test("strips python fences", () => {
  const raw = "```python\nprint('hello')\n```";
  assert.strictEqual(cleanCode(raw), "print('hello')");
});
test("handles code with no fences", () => {
  const raw = "public class Main {}";
  assert.strictEqual(cleanCode(raw), "public class Main {}");
});
test("removes preamble text", () => {
  const raw = "Here is the code:\n\npublic class Main {}";
  const result = cleanCode(raw);
  assert(!result.toLowerCase().startsWith("here"), "Should remove preamble");
});
test("handles empty string", () => {
  assert.strictEqual(cleanCode(""), "");
});
test("handles null", () => {
  assert.strictEqual(cleanCode(null), "");
});

console.log("\n=== C / JavaScript Detection Regression Tests ===");
const { normalizeLanguage } = require("../src/utils/langDetect");
test("detects plain c from 'in c'", () => {
  assert.strictEqual(detectLanguage("write a program in c to add two numbers", null), "c");
});
test("detects plain c from 'binary search in c'", () => {
  assert.strictEqual(detectLanguage("binary search in c", null), "c");
});
test("detects plain c from 'c program'", () => {
  assert.strictEqual(detectLanguage("c program to reverse a string", null), "c");
});
test("detects c from .c filename", () => {
  assert.strictEqual(detectLanguage("anything", "main.c"), "c");
});
test("javascript is NOT misdetected as java", () => {
  assert.strictEqual(detectLanguage("write a javascript program to sort an array", null), "javascript");
  assert.strictEqual(detectLanguage("javascript fetch example", null), "javascript");
});
test("c++ still wins over plain c", () => {
  assert.strictEqual(detectLanguage("merge sort in c++", null), "cpp");
});
test("c# still wins over plain c", () => {
  assert.strictEqual(detectLanguage("hello world in c#", null), "csharp");
});
test("normalizeLanguage maps aliases", () => {
  assert.strictEqual(normalizeLanguage("py"), "python");
  assert.strictEqual(normalizeLanguage("C++"), "cpp");
  assert.strictEqual(normalizeLanguage("js"), "javascript");
  assert.strictEqual(normalizeLanguage("java"), "java");
  assert.strictEqual(normalizeLanguage("c"), "c");
});

console.log("\n=== Per-Language Cleaner Tests ===");
test("C output keeps #include lines", () => {
  const raw = "```c\n#include <stdio.h>\nint main(void) { return 0; }\n```";
  const out = cleanCode(raw, "c");
  assert(out.includes("#include <stdio.h>"), "must keep #include");
  assert(out.includes("int main"), "must keep main");
});
test("Java output keeps imports and public class", () => {
  const raw = "```java\nimport java.util.Scanner;\npublic class Main { public static void main(String[] args) {} }\n```";
  const out = cleanCode(raw, "java");
  assert(out.includes("import java.util.Scanner;"), "must keep import");
  assert(out.includes("public class Main"), "must keep class");
});
test("Python indentation is preserved exactly", () => {
  const raw = "```python\ndef f():\n    if True:\n        return 1\n    return 0\n```";
  const out = cleanCode(raw, "python");
  assert(out.includes("\n        return 1"), "8-space indent must survive");
  assert(out.includes("\n    return 0"), "4-space indent must survive");
});

console.log("\n=== Class Name Derivation Tests ===");
const { deriveClassName } = require("../src/utils/className");
test("'write binary search' -> BinarySearch", () => {
  assert.strictEqual(deriveClassName("write binary search"), "BinarySearch");
});
test("'binary search in java' -> BinarySearch", () => {
  assert.strictEqual(deriveClassName("binary search in java"), "BinarySearch");
});
test("'check palindrome' -> CheckPalindrome", () => {
  assert.strictEqual(deriveClassName("check palindrome"), "CheckPalindrome");
});
test("'fibonacci series' -> FibonacciSeries", () => {
  assert.strictEqual(deriveClassName("fibonacci series"), "FibonacciSeries");
});
test("'reverse a linked list' -> ReverseLinkedList", () => {
  assert.strictEqual(deriveClassName("reverse a linked list"), "ReverseLinkedList");
});
test("'bubble sort' -> BubbleSort", () => {
  assert.strictEqual(deriveClassName("bubble sort"), "BubbleSort");
});
test("empty prompt -> Solution (never Main)", () => {
  assert.strictEqual(deriveClassName(""), "Solution");
  assert.strictEqual(deriveClassName(null), "Solution");
  assert.strictEqual(deriveClassName("write a program in java"), "Solution");
});
test("digit-leading name gets Program prefix", () => {
  const name = deriveClassName("2 sum problem");
  assert(!/^\d/.test(name), "must not start with a digit");
  assert(name.startsWith("Program"), "digit-leading names are prefixed");
});
test("derived name is capped and valid", () => {
  const name = deriveClassName("implement a very efficient algorithm for finding the kth smallest element in an unsorted array quickly");
  assert(name.length <= 40 + "Program".length, "length capped");
  assert(/^[A-Z][A-Za-z0-9]*$/.test(name), "valid class identifier");
});

console.log("\n=== Code Validator Tests ===");
const { validateCode } = require("../src/utils/codeValidator");
test("valid C passes", () => {
  const r = validateCode("#include <stdio.h>\nint main(void) { printf(\"hi\"); return 0; }", "c");
  assert.strictEqual(r.valid, true, JSON.stringify(r.problems));
});
test("C without main fails", () => {
  const r = validateCode("#include <stdio.h>\nint add(int a, int b) { return a + b; }", "c");
  assert.strictEqual(r.valid, false);
});
test("C with unbalanced braces fails", () => {
  const r = validateCode("#include <stdio.h>\nint main(void) { return 0;", "c");
  assert.strictEqual(r.valid, false);
});
test("valid Java passes", () => {
  const r = validateCode("public class Main { public static void main(String[] args) {} }", "java");
  assert.strictEqual(r.valid, true, JSON.stringify(r.problems));
});
test("Java without main fails", () => {
  const r = validateCode("public class Main { int x; }", "java");
  assert.strictEqual(r.valid, false);
});
test("valid Python passes", () => {
  const r = validateCode("def f():\n    return [1, 2, (3, 4)]\n", "python");
  assert.strictEqual(r.valid, true, JSON.stringify(r.problems));
});
test("Python with mixed tabs/spaces fails", () => {
  const r = validateCode("def f():\n\treturn 1\ndef g():\n    return 2\n", "python");
  assert.strictEqual(r.valid, false);
});
test("empty code fails", () => {
  assert.strictEqual(validateCode("", "python").valid, false);
});

console.log("\n=== Java Structure / Anti-Mangling Tests (FIXES.md G) ===");
const { analyzeJavaClasses, findJavaEntryClass, resolveJavaFileBase } = require("../src/utils/className");
const { fixJavaCode } = require("../src/utils/javaFixer");

const TWO_CLASS_JAVA = [
  "public class BinaryTree {",
  "    static class TreeNode {",
  "        int data;",
  "        TreeNode left, right;",
  "        TreeNode(int data) { this.data = data; }",
  "    }",
  "    private TreeNode root;",
  "    public static void main(String[] args) {",
  "        BinaryTree tree = new BinaryTree();",
  "    }",
  "}",
].join("\n");

// The exact mangled shape the old javaFixer produced live: outer and
// inner class both renamed to one derived name, the helper's
// constructor left behind under its original name.
const MANGLED_JAVA = [
  "class BinaryTreeLinkedList {",
  "    static class BinaryTreeLinkedList {",
  "        int data;",
  "        BinaryTreeLinkedList left, right;",
  "        TreeNode(int data) { this.data = data; }",
  "    }",
  "    private BinaryTreeLinkedList root;",
  "    public static void main(String[] args) {",
  "        BinaryTreeLinkedList tree = new BinaryTreeLinkedList();",
  "    }",
  "}",
].join("\n");

test("entry class is the class containing main, not the last class declared", () => {
  assert.strictEqual(findJavaEntryClass(TWO_CLASS_JAVA), "BinaryTree");
});
test("entry class falls back to the single top-level class when there is no main", () => {
  assert.strictEqual(findJavaEntryClass("class OnlyOne { int x; }"), "OnlyOne");
  assert.strictEqual(findJavaEntryClass("class A {} class B {}"), null);
});
test("analyzeJavaClasses lists declared + top-level classes", () => {
  const a = analyzeJavaClasses(TWO_CLASS_JAVA);
  assert.deepStrictEqual(a.declaredClasses, ["BinaryTree", "TreeNode"]);
  assert.deepStrictEqual(a.topLevelClasses, ["BinaryTree"]);
});
test("resolveJavaFileBase prefers the code's entry class over the prompt-derived name", () => {
  assert.strictEqual(
    resolveJavaFileBase(TWO_CLASS_JAVA, "write a java program to implement binary tree using linked list"),
    "BinaryTree"
  );
});
test("fixJavaCode never renames classes, whatever filename it is given", () => {
  const out = fixJavaCode(TWO_CLASS_JAVA, "BinaryTreeLinkedList.java");
  assert.strictEqual(out, TWO_CLASS_JAVA);
  assert(out.includes("static class TreeNode"));
  assert(out.includes("TreeNode(int data)"));
});
test("two-class Java (helper + main class) passes validation", () => {
  const r = validateCode(TWO_CLASS_JAVA, "java");
  assert.strictEqual(r.valid, true, JSON.stringify(r.problems));
});
test("mangled Java fails validation: duplicate class name reason", () => {
  const r = validateCode(MANGLED_JAVA, "java");
  assert.strictEqual(r.valid, false);
  assert(
    r.problems.some((p) => p.includes("more than once") && p.includes("BinaryTreeLinkedList")),
    JSON.stringify(r.problems)
  );
});
test("mangled Java fails validation: orphan constructor reason", () => {
  const r = validateCode(MANGLED_JAVA, "java");
  assert.strictEqual(r.valid, false);
  assert(
    r.problems.some((p) => p.includes("constructor") && p.includes("TreeNode")),
    JSON.stringify(r.problems)
  );
});
test("enum with constructor + constant class bodies is not flagged as orphan", () => {
  const code = [
    "public class EnumDemo {",
    "    enum Size {",
    "        SMALL(1) { String label() { return \"s\"; } },",
    "        LARGE(2) { String label() { return \"l\"; } };",
    "        private final int v;",
    "        Size(int v) { this.v = v; }",
    "    }",
    "    public static void main(String[] args) { System.out.println(Size.SMALL); }",
    "}",
  ].join("\n");
  const r = validateCode(code, "java");
  assert.strictEqual(r.valid, true, JSON.stringify(r.problems));
});

console.log("\n=== Cleaner String-Safety Regression Tests (FIXES.md H) ===");
test("C: block-comment pattern inside a string literal survives cleaning", () => {
  const out = cleanCode('#include <stdio.h>\nint main(void) { printf("/* done */\\n"); return 0; }', "c");
  assert(out.includes("/* done */"), out);
});
test("Java: block-comment pattern inside a string literal survives cleaning", () => {
  const out = cleanCode('public class T { public static void main(String[] a) { System.out.println("/* hi */"); } }', "java");
  assert(out.includes("/* hi */"), out);
});
test("Java: URL string survives; trailing line comment removed", () => {
  const out = cleanCode('String u = "https://example.com/a"; // trailingnote', "java");
  assert(out.includes("https://example.com/a"), out);
  assert(!out.includes("trailingnote"), out);
});
test("block comment between tokens becomes a space (tokens never fuse)", () => {
  const out = cleanCode("int/**/x = 1;", "c");
  assert(out.includes("int x = 1;"), out);
});
test("real C comments are still removed", () => {
  const out = cleanCode("/* header note */\nint x = 1; // setx", "c");
  assert(!out.includes("header note") && !out.includes("setx") && out.includes("int x = 1;"), out);
});
test("Python: assigned triple-quoted string keeps its content", () => {
  const out = cleanCode('TEXT = """alpha\nbeta"""\nprint(TEXT)', "python");
  assert(out.includes("alpha") && out.includes("beta"), JSON.stringify(out));
});
test("Python: '#' line inside a multi-line string survives", () => {
  const out = cleanCode('s = """x\n# keepme\ny"""\nprint(s)', "python");
  assert(out.includes("keepme"), JSON.stringify(out));
});
test("Python: '#' inside a string survives; real comment removed", () => {
  const out = cleanCode('s = "a # b"  # realnote\nprint(s)', "python");
  assert(out.includes("a # b") && !out.includes("realnote"), JSON.stringify(out));
});
test("Python: function docstring survives cleaning", () => {
  const out = cleanCode('def f():\n    """Docstring text."""\n    return 1\nprint(f())', "python");
  assert(out.includes("Docstring text."), JSON.stringify(out));
});
test("Python: shebang line is preserved, trailing comment removed", () => {
  const out = cleanCode("#!/usr/bin/env python3\nprint('x') # zznote", "python");
  assert(out.startsWith("#!/usr/bin/env python3"), JSON.stringify(out));
  assert(!out.includes("zznote"), JSON.stringify(out));
});
test("JS: multi-line template literal with a // line survives", () => {
  const out = cleanCode("const url = `https://example.com\n// stillstring\nend`;\nconsole.log(url);", "javascript");
  assert(out.includes("stillstring"), JSON.stringify(out));
});
test("fence sequence inside a string literal survives cleaning", () => {
  const out = cleanCode('s = "```"\nprint(s)', "python");
  assert(out.includes('"```"'), JSON.stringify(out));
});

console.log("\n=== Request Validator Middleware Tests (FIXES.md H) ===");
const { validateGenerateRequest } = require("../src/middleware/validator");
function runValidator(reqProps) {
  const req = { body: {}, query: {}, method: "GET", ...reqProps };
  const res = {
    statusCode: null,
    payload: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
  };
  let nextCalled = false;
  validateGenerateRequest(req, res, () => { nextCalled = true; });
  return { req, res, nextCalled };
}
test("POST with prompt only in the query string is accepted", () => {
  const { req, res, nextCalled } = runValidator({ method: "POST", body: {}, query: { prompt: "hello" } });
  assert.strictEqual(nextCalled, true);
  assert.strictEqual(req.codePrompt, "hello");
  assert.strictEqual(res.statusCode, null);
});
test("POST body prompt still wins over the query prompt", () => {
  const { req } = runValidator({ method: "POST", body: { prompt: "frombody" }, query: { q: "fromquery" } });
  assert.strictEqual(req.codePrompt, "frombody");
});
test("no prompt anywhere -> 400, next not called", () => {
  const { res, nextCalled } = runValidator({ method: "POST", body: {}, query: {} });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res.statusCode, 400);
});

console.log("\n=== DPOS Detection Tests ===");
test("DPOS C topics detect as c", () => {
  const prompts = [
    "producer consumer problem using semaphore",
    "zombie process program",
    "orphan process program",
    "fork and exec program",
    "pthread program to print odd and even numbers",
    "reader writer problem",
    "dining philosophers problem",
    "round robin scheduling",
    "fcfs cpu scheduling program",
    "sjf scheduling with burst time",
    "banker's algorithm deadlock",
    "page replacement fifo lru optimal",
    "first fit best fit worst fit memory allocation",
    "disk scheduling scan and c-scan",
    "file operations using system calls",
    "dpos program for mutex",
    "dps code for semaphore",
  ];
  for (const p of prompts) {
    assert.strictEqual(detectLanguage(p, null), "c", p);
  }
});
test("DPOS shell scripts detect as bash", () => {
  assert.strictEqual(detectLanguage("shell script to check palindrome", null), "bash");
  assert.strictEqual(detectLanguage("shell scripting calculator program", null), "bash");
  assert.strictEqual(detectLanguage("dps shell script to check prime number", null), "bash");
  assert.strictEqual(detectLanguage("anything", "palindrome.sh"), "bash");
  assert.strictEqual(detectLanguage("linux script to check palindrome", null), "bash");
  assert.strictEqual(detectLanguage("unix script for factorial", null), "bash");
  assert.strictEqual(detectLanguage("dpos linux me prime number check karo", null), "bash");
  assert.strictEqual(detectLanguage("dps terminal script calculator", null), "bash");
  assert.strictEqual(detectLanguage("dpos linux program in java", null), "java");
  assert.strictEqual(detectLanguage("producer consumer problem using semaphore dpos", null), "c");
});
test("explicit language still wins over DPOS topic", () => {
  assert.strictEqual(detectLanguage("producer consumer problem in java", null), "java");
  assert.strictEqual(detectLanguage("producer consumer in python", null), "python");
  assert.strictEqual(detectLanguage("round robin scheduling in c++", null), "cpp");
  assert.strictEqual(detectLanguage("javascript producer consumer example", null), "javascript");
});
test("vhdl hints still work and are not stolen by DPOS", () => {
  assert.strictEqual(detectLanguage("vhdl entity for a counter", null), "vhdl");
  assert.strictEqual(detectLanguage("fpga process with signal", null), "vhdl");
  assert.strictEqual(detectLanguage("binary search in c", null), "c");
});

console.log("\n=== DPOS System Prompt Tests ===");
const { SYSTEM_PROMPT } = require("../src/utils/systemPrompt");
test("system prompt covers DPOS topics", () => {
  const topics = [
    "DPOS", "Design Principles of Operating System", "Shell scripting",
    "fork", "vfork", "zombie process", "orphan process",
    "pthread", "semaphore", "mutex",
    "Producer-consumer", "reader-writer", "dining philosophers",
    "FCFS", "SJF", "SRTF", "Round Robin", "Priority scheduling",
    "Deadlock", "Banker's algorithm",
    "Page replacement", "FIFO", "LRU", "Optimal",
    "First Fit", "Best Fit", "Worst Fit",
    "Disk scheduling", "SSTF", "SCAN", "C-SCAN",
    "File operations", "system calls",
  ];
  for (const t of topics) {
    assert(SYSTEM_PROMPT.includes(t), `system prompt must mention ${t}`);
  }
});
test("system prompt keeps DPOS code compilable and terminating", () => {
  for (const s of [
    "gcc -std=c11 -pthread",
    "#define _POSIX_C_SOURCE 200809L",
    "unistd.h", "sys/types.h", "sys/wait.h", "pthread.h", "semaphore.h", "fcntl.h",
    "MUST terminate", "bounded", "every thread is joined",
    "#!/bin/bash",
  ]) {
    assert(SYSTEM_PROMPT.includes(s), `system prompt must mention ${s}`);
  }
});
test("system prompt keeps the original code-only contract", () => {
  for (const s of ["RULE 1 - ZERO COMMENTS", "RULE 2 - NO EXTRA TEXT", "RULE 3 - NO MARKDOWN", "RULE 5 - JAVA CLASS NAMING"]) {
    assert(SYSTEM_PROMPT.includes(s), `system prompt must keep ${s}`);
  }
});
test("bash cleaner keeps $# and array length, strips real comments", () => {
  const raw = "#!/bin/bash\n# demo comment\necho \"args=$#\"\narr=(1 2 3)\necho \"${#arr[@]}\" # length\n";
  const out = cleanCode(raw, "bash");
  assert(out.startsWith("#!/bin/bash"), "shebang kept");
  assert(out.includes('echo "args=$#"'), "$# kept");
  assert(out.includes('echo "${#arr[@]}"'), "array length kept");
  assert(!out.includes("demo comment"), "comment stripped");
  assert(!out.includes("# length"), "trailing comment stripped");
});

console.log("\n=== DPOS Answer Format Tests (command, program, command) ===");
const {
  isDposQuestion,
  resolveDposFilename,
  stripDposCommands,
  wrapDposAnswer,
} = require("../src/utils/dposFormat");
const DPOS_C_CODE =
  "#define _POSIX_C_SOURCE 200809L\n#include <stdio.h>\n#include <semaphore.h>\nint main(void) { printf(\"producer consumer\\n\"); return 0; }";
test("DPOS C answer: gedit command, full program, gcc command, in order", () => {
  const out = wrapDposAnswer(
    DPOS_C_CODE,
    "producer consumer problem using semaphore in A5Q1.c",
    "c",
    ""
  );
  const lines = out.split("\n");
  assert.strictEqual(lines[0], "gedit A5Q1.c");
  assert.strictEqual(lines[lines.length - 1], "gcc A5Q1.c -o A5Q1 -pthread && ./A5Q1");
  assert(out.includes(DPOS_C_CODE), "complete program in the middle, nothing missing");
  assert(out.indexOf("gedit A5Q1.c") < out.indexOf("#include <stdio.h>"));
  assert(out.indexOf("int main") < out.indexOf("gcc A5Q1.c"));
});
test("DPOS shell answer: gedit command, full script, chmod command", () => {
  const script = "#!/bin/bash\nname=\"${1:-Sunny}\"\necho \"$name\"";
  const out = wrapDposAnswer(script, "shell script to print a name", "bash", "");
  const lines = out.split("\n");
  assert.strictEqual(lines[0], "gedit PrintName.sh");
  assert.strictEqual(lines[lines.length - 1], "chmod +x PrintName.sh && ./PrintName.sh");
  assert(out.includes(script), "complete script in the middle");
});
test("user filename wins for DPOS commands", () => {
  assert.strictEqual(
    resolveDposFilename("zombie process program", "c", "exp4.c"),
    "exp4.c"
  );
  const out = wrapDposAnswer(DPOS_C_CODE, "zombie process program", "c", "exp4.c");
  assert(out.startsWith("gedit exp4.c\n"));
  assert(out.endsWith("gcc exp4.c -o exp4 -pthread && ./exp4"));
});
test("non-DPOS answers are byte-identical (purana kuch change nahi)", () => {
  const java = "public class BinarySearch { public static void main(String[] args) {} }";
  assert.strictEqual(wrapDposAnswer(java, "binary search in java", "java", ""), java);
  assert.strictEqual(
    wrapDposAnswer(java, "producer consumer problem in java", "java", ""),
    java,
    "explicit Java DPOS topic stays old format"
  );
  const py = "def binary_search(a, x):\n    return -1";
  assert.strictEqual(wrapDposAnswer(py, "binary search in python", "python", ""), py);
  const c = "#include <stdio.h>\nint main(void) { return 0; }";
  assert.strictEqual(wrapDposAnswer(c, "binary search in c", "c", ""), c);
  assert.strictEqual(isDposQuestion("binary search in c", "c"), false);
  assert.strictEqual(isDposQuestion("producer consumer in java", "java"), false);
});
test("model-written command lines are stripped, canonical ones added once", () => {
  const messy =
    "gedit Wrong.c\n" + DPOS_C_CODE + "\ngcc Wrong.c -o Wrong && ./Wrong";
  assert.strictEqual(stripDposCommands(messy, "c"), DPOS_C_CODE);
  const out = wrapDposAnswer(messy, "producer consumer using semaphore", "c", "");
  assert.strictEqual(out.match(/gedit /g).length, 1, "exactly one gedit line");
  assert.strictEqual(out.match(/gcc /g).length, 1, "exactly one gcc line");
  assert(!out.includes("Wrong.c"), "model filename replaced by canonical name");
});
test("system prompt describes DPOS three-part format, old format otherwise", () => {
  for (const s of [
    "RULE 15 - DPOS ANSWER FORMAT",
    "gedit A5Q1.c",
    "gcc A5Q1.c -o A5Q1 -pthread && ./A5Q1",
    "chmod +x script.sh && ./script.sh",
    "Every other question keeps the exact old format",
  ]) {
    assert(SYSTEM_PROMPT.includes(s), `system prompt must mention ${s}`);
  }
});

console.log("\n=== Concurrency Semaphore Tests ===");
const { Semaphore } = require("../src/utils/concurrency");
test("semaphore never exceeds max concurrent", async () => {
  // Covered properly in the async section below; this is a placeholder
  // guard so the sync harness structure stays unchanged.
  assert.strictEqual(typeof Semaphore, "function");
});

console.log(`\n=============================`);
console.log(`Results (sync): ${passed} passed, ${failed} failed`);
console.log(`=============================\n`);

// ---------------------------------------------------------------------------
// Async tests (failover chain + semaphore) with clearly-labeled stubs.
// These stubs are TEST ONLY — they are not real AI responses.
// ---------------------------------------------------------------------------
(async () => {
  const { createProviderChain } = require("../src/utils/aiProvider");
  let aPassed = 0;
  let aFailed = 0;

  async function atest(name, fn) {
    try {
      await fn();
      console.log(`  ✓ ${name}`);
      aPassed++;
    } catch (err) {
      console.log(`  ✗ ${name}`);
      console.log(`    ${err.message}`);
      aFailed++;
    }
  }

  console.log("=== Provider Failover / Sticky Tests (stubbed providers, TEST ONLY) ===");
  await atest("Groq success -> provider=groq, NVIDIA untouched", async () => {
    let nvidiaCalled = false;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      stubMode: () => false,
      groqCall: async () => ({ content: "code", usage: {}, model: "g" }),
      nvidiaCall: async () => {
        nvidiaCalled = true;
        return { content: "n", usage: {}, model: "n" };
      },
    });
    const r = await chain.callAI([], {});
    assert.strictEqual(r.provider, "groq");
    assert.strictEqual(nvidiaCalled, false);
  });
  await atest("Sticky: Groq fails Q1 -> Q1 errors (PROVIDER_FAILED_COOLDOWN), NVIDIA NOT called; Q2 served by NVIDIA only", async () => {
    let nvidiaCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        const e = new Error("groq down");
        e.status = 503;
        throw e;
      },
      nvidiaCall: async () => {
        nvidiaCalls++;
        return { content: "nv code", usage: {}, model: "nv" };
      },
    });
    chain.resetState();
    // Q1: only Plan A is called; its failure errors THIS question and
    // benches Plan A. One question = one key.
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "PROVIDER_FAILED_COOLDOWN" &&
        err.provider === "groq" &&
        err.nextProvider === "nvidia" &&
        err.message.includes("groq down")
    );
    assert.strictEqual(nvidiaCalls, 0);
    assert.strictEqual(chain.getProviderState().groq, "cooldown");
    assert.strictEqual(chain.getProviderState().nvidia, "up");
    // Q2: Plan A is benched, so Plan B serves — alone.
    const r = await chain.callAI([], {});
    assert.strictEqual(r.provider, "nvidia");
    assert.strictEqual(r.content, "nv code");
    assert.strictEqual(nvidiaCalls, 1);
    chain.resetState();
  });
  await atest("Groq missing, NVIDIA configured -> NVIDIA used directly", async () => {
    const chain = createProviderChain({
      groqConfigured: () => false,
      nvidiaConfigured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        throw new Error("must not be called");
      },
      nvidiaCall: async () => ({ content: "nv", usage: {}, model: "nv" }),
    });
    const r = await chain.callAI([], {});
    assert.strictEqual(r.provider, "nvidia");
  });
  await atest("Sticky: both legs fail on successive questions -> third question gets ALL_PROVIDERS_COOLDOWN (503) with zero provider calls", async () => {
    let groqCalls = 0;
    let nvidiaCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        groqCalls++;
        throw new Error("groq boom");
      },
      nvidiaCall: async () => {
        nvidiaCalls++;
        throw new Error("nvidia boom");
      },
    });
    chain.resetState();
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "PROVIDER_FAILED_COOLDOWN" &&
        err.provider === "groq" &&
        err.message.includes("groq boom")
    );
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "PROVIDER_FAILED_COOLDOWN" &&
        err.provider === "nvidia" &&
        err.message.includes("nvidia boom")
    );
    const callsBefore = groqCalls + nvidiaCalls;
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "ALL_PROVIDERS_COOLDOWN" &&
        err.status === 503 &&
        typeof err.retryAt === "string"
    );
    // The all-cooldown rejection must not have called any provider.
    assert.strictEqual(groqCalls + nvidiaCalls, callsBefore);
    chain.resetState();
  });
  await atest("no providers configured -> MISSING_API_KEY", async () => {
    const chain = createProviderChain({
      groqConfigured: () => false,
      nvidiaConfigured: () => false,
      stubMode: () => false,
      groqCall: async () => ({}),
      nvidiaCall: async () => ({}),
    });
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.code === "MISSING_API_KEY"
    );
  });
  await atest("NVIDIA default is Nemotron Ultra (live-verified), fallbacks are the other live-verified models", async () => {
    const { candidateModels, NVIDIA_MODELS, isModelNotFound } = require("../src/utils/nvidiaClient");
    delete process.env.NVIDIA_MODEL;
    const models = candidateModels();
    // Live-verified with Sunny's real key on 2026-10-20: Nemotron
    // Ultra returned correct C code, gpt-oss-20b correct Python code,
    // gemma-4 answered. The old NEUTRON catalog models failed live
    // (410/410/404) and are excluded from the chain.
    assert.strictEqual(models[0], "nvidia/nemotron-3-ultra-550b-a55b");
    assert.deepStrictEqual(NVIDIA_MODELS, [
      "nvidia/nemotron-3-ultra-550b-a55b",
      "openai/gpt-oss-20b",
      "google/gemma-4-31b-it",
    ]);
    for (const m of NVIDIA_MODELS) assert(models.includes(m), `missing ${m}`);
    assert.strictEqual(isModelNotFound({ status: 404 }), true);
    assert.strictEqual(isModelNotFound({ status: 410 }), true);
    assert.strictEqual(isModelNotFound({ status: 500 }), false);
  });

  console.log("\n=== Plan C Tests (second Groq key, stubbed providers, TEST ONLY) ===");
  await atest("Plan C sticky: A fails Q1, B fails Q2, C answers Q3 (exactly one key per question)", async () => {
    let aCalls = 0;
    let bCalls = 0;
    let cCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      groq2Configured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        aCalls++;
        const e = new Error("groq A rate limited");
        e.status = 429;
        throw e;
      },
      nvidiaCall: async () => {
        bCalls++;
        throw new Error("nvidia boom");
      },
      groq2Call: async () => {
        cCalls++;
        return { content: "plan-c code", usage: {}, model: "g2" };
      },
    });
    chain.resetState();
    // Q1: only A is tried; it fails and is benched. B and C untouched.
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.code === "PROVIDER_FAILED_COOLDOWN" && err.provider === "groq"
    );
    assert.deepStrictEqual([aCalls, bCalls, cCalls], [1, 0, 0]);
    // Q2: only B is tried (A benched); it fails and is benched. C untouched.
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.code === "PROVIDER_FAILED_COOLDOWN" && err.provider === "nvidia"
    );
    assert.deepStrictEqual([aCalls, bCalls, cCalls], [1, 1, 0]);
    // Q3: only C remains eligible and serves the question.
    const r = await chain.callAI([], {});
    assert.strictEqual(r.provider, "groq2");
    assert.strictEqual(r.content, "plan-c code");
    assert.deepStrictEqual([aCalls, bCalls, cCalls], [1, 1, 1]);
    chain.resetState();
  });
  await atest("Plan C unset -> legs A->B only; each failure benches its leg, then ALL_PROVIDERS_COOLDOWN; C never called", async () => {
    let groq2Called = false;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      groq2Configured: () => false,
      stubMode: () => false,
      groqCall: async () => {
        throw new Error("groq boom");
      },
      nvidiaCall: async () => {
        throw new Error("nvidia boom");
      },
      groq2Call: async () => {
        groq2Called = true;
        return { content: "must not happen", usage: {}, model: "g2" };
      },
    });
    chain.resetState();
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "PROVIDER_FAILED_COOLDOWN" &&
        err.provider === "groq" &&
        err.message.includes("groq boom")
    );
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) =>
        err.code === "PROVIDER_FAILED_COOLDOWN" &&
        err.provider === "nvidia" &&
        err.message.includes("nvidia boom")
    );
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.code === "ALL_PROVIDERS_COOLDOWN"
    );
    assert.strictEqual(groq2Called, false);
    chain.resetState();
  });
  await atest("Plan A healthy -> NVIDIA and Plan C never invoked", async () => {
    let nvidiaCalls = 0;
    let groq2Calls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      groq2Configured: () => true,
      stubMode: () => false,
      groqCall: async () => ({ content: "a code", usage: {}, model: "g" }),
      nvidiaCall: async () => {
        nvidiaCalls++;
        return { content: "b", usage: {}, model: "n" };
      },
      groq2Call: async () => {
        groq2Calls++;
        return { content: "c", usage: {}, model: "g2" };
      },
    });
    const r = await chain.callAI([], {});
    assert.strictEqual(r.provider, "groq");
    assert.strictEqual(nvidiaCalls, 0);
    assert.strictEqual(groq2Calls, 0);
  });
  await atest("Groq secondary slot without key -> MISSING_API_KEY naming GROQ_API_KEY_2", async () => {
    const { callGroqWithRetry } = require("../src/utils/groqClient");
    delete process.env.CODEAI_TEST_STUB;
    delete process.env.GROQ_API_KEY_2;
    await assert.rejects(
      () => callGroqWithRetry([{ role: "user", content: "x" }], { keySlot: "secondary" }),
      (err) =>
        err.code === "MISSING_API_KEY" && err.message.includes("GROQ_API_KEY_2")
    );
  });
  await atest("Groq stub counts calls per key slot", async () => {
    const gc = require("../src/utils/groqClient");
    process.env.CODEAI_TEST_STUB = "1";
    try {
      const beforePrimary = gc.getStubCallCountForSlot("primary");
      const beforeSecondary = gc.getStubCallCountForSlot("secondary");
      await gc.callGroqWithRetry([{ role: "user", content: "x" }], { keySlot: "secondary" });
      await gc.callGroqWithRetry([{ role: "user", content: "x" }], {});
      assert.strictEqual(gc.getStubCallCountForSlot("secondary"), beforeSecondary + 1);
      assert.strictEqual(gc.getStubCallCountForSlot("primary"), beforePrimary + 1);
    } finally {
      delete process.env.CODEAI_TEST_STUB;
    }
  });
  await atest("health providers include groq2 + providerState (up -> cooldown after a failure)", async () => {
    const express = require("express");
    const adminRoute = require("../src/routes/admin");
    const {
      createProviderChain: makeChain,
      resetProviderState,
    } = require("../src/utils/aiProvider");
    const app = express();
    app.use("/api", adminRoute);
    const srv = app.listen(0);
    try {
      const base = `http://127.0.0.1:${srv.address().port}/api/health`;
      resetProviderState();
      delete process.env.GROQ_API_KEY_2;
      let body = await (await fetch(base)).json();
      assert.strictEqual(body.providers.groq2, false);
      assert.strictEqual(body.groq2KeyConfigured, false);
      // With Plan A/B keys present, both legs report "up"; the
      // unconfigured groq2 leg is omitted from providerState.
      process.env.GROQ_API_KEY = "test-only-not-a-real-key";
      process.env.NVIDIA_API_KEY = "test-only-not-a-real-key";
      body = await (await fetch(base)).json();
      assert.strictEqual(body.providerState.groq, "up");
      assert.strictEqual(body.providerState.nvidia, "up");
      assert.strictEqual("groq2" in body.providerState, false);
      process.env.GROQ_API_KEY_2 = "test-only-not-a-real-key";
      body = await (await fetch(base)).json();
      assert.strictEqual(body.providers.groq2, true);
      assert.strictEqual(body.groq2KeyConfigured, true);
      assert.strictEqual(body.providerState.groq2, "up");
      // A failure recorded on the shared circuit breaker (via a
      // stubbed chain instance, TEST ONLY) is visible in health.
      const chain = makeChain({
        groqConfigured: () => true,
        nvidiaConfigured: () => true,
        groq2Configured: () => true,
        stubMode: () => false,
        groqCall: async () => {
          throw new Error("health-test groq failure");
        },
        nvidiaCall: async () => ({ content: "n", usage: {}, model: "n" }),
        groq2Call: async () => ({ content: "c", usage: {}, model: "c" }),
      });
      await assert.rejects(() => chain.callAI([], {}));
      body = await (await fetch(base)).json();
      assert.strictEqual(body.providerState.groq, "cooldown");
      assert.strictEqual(body.providerState.nvidia, "up");
      assert.strictEqual(body.providerState.groq2, "up");
    } finally {
      resetProviderState();
      delete process.env.GROQ_API_KEY;
      delete process.env.NVIDIA_API_KEY;
      delete process.env.GROQ_API_KEY_2;
      srv.close();
    }
  });

  console.log("\n=== Sticky Failover Behaviour Tests (one question = one key, TEST ONLY) ===");
  await atest("Sticky: cooldown expiry makes Plan A eligible again and it serves the next question", async () => {
    process.env.PROVIDER_COOLDOWN_MS = "40";
    let groqBehavior = "fail";
    let groqCalls = 0;
    let nvidiaCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        groqCalls++;
        if (groqBehavior === "fail") throw new Error("groq down");
        return { content: "a code", usage: {}, model: "g" };
      },
      nvidiaCall: async () => {
        nvidiaCalls++;
        return { content: "b code", usage: {}, model: "n" };
      },
    });
    chain.resetState();
    try {
      await assert.rejects(
        () => chain.callAI([], {}),
        (err) => err.code === "PROVIDER_FAILED_COOLDOWN"
      );
      const rB = await chain.callAI([], {}); // A benched -> B serves
      assert.strictEqual(rB.provider, "nvidia");
      await new Promise((r) => setTimeout(r, 90)); // let the 40ms cooldown lapse
      groqBehavior = "ok";
      const rA = await chain.callAI([], {}); // A eligible again -> A serves
      assert.strictEqual(rA.provider, "groq");
      assert.strictEqual(rA.content, "a code");
      assert.deepStrictEqual([groqCalls, nvidiaCalls], [2, 1]);
      assert.strictEqual(chain.getProviderState().groq, "up");
    } finally {
      delete process.env.PROVIDER_COOLDOWN_MS;
      chain.resetState();
    }
  });
  await atest("Sticky: 429/quota failure benches for RATE_LIMIT_COOLDOWN_MS, not the general cooldown", async () => {
    process.env.PROVIDER_COOLDOWN_MS = "30";
    process.env.RATE_LIMIT_COOLDOWN_MS = "60000";
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => false,
      groq2Configured: () => false,
      stubMode: () => false,
      groqCall: async () => {
        const e = new Error("rate limit reached for this key");
        e.status = 429;
        throw e;
      },
      nvidiaCall: async () => ({}),
      groq2Call: async () => ({}),
    });
    chain.resetState();
    try {
      await assert.rejects(
        () => chain.callAI([], {}),
        (err) =>
          err.code === "PROVIDER_FAILED_COOLDOWN" && err.cooldownMs === 60000
      );
      await new Promise((r) => setTimeout(r, 80)); // past the 30ms general cooldown
      // Still benched: the rate-limit cooldown (60s) was applied.
      assert.strictEqual(chain.getProviderState().groq, "cooldown");
    } finally {
      delete process.env.PROVIDER_COOLDOWN_MS;
      delete process.env.RATE_LIMIT_COOLDOWN_MS;
      chain.resetState();
    }
  });
  await atest("Sticky: provider retry-after hint overrides the cooldown (capped at 15 min)", async () => {
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => false,
      groq2Configured: () => false,
      stubMode: () => false,
      groqCall: async () => {
        const e = new Error("slow down");
        e.status = 429;
        e.retryAfterSeconds = 120;
        throw e;
      },
      nvidiaCall: async () => ({}),
      groq2Call: async () => ({}),
    });
    chain.resetState();
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.cooldownMs === 120000
    );
    // An absurd hint is capped at 15 minutes.
    const chain2 = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => false,
      groq2Configured: () => false,
      stubMode: () => false,
      groqCall: async () => {
        const e = new Error("slow down");
        e.retryAfterSeconds = 99999;
        throw e;
      },
      nvidiaCall: async () => ({}),
      groq2Call: async () => ({}),
    });
    chain2.resetState();
    await assert.rejects(
      () => chain2.callAI([], {}),
      (err) => err.cooldownMs === 15 * 60 * 1000
    );
    chain2.resetState();
  });
  await atest("Sticky: validation self-repair retry stays on the same leg (initial + repair both via Plan A)", async () => {
    // generate.js calls callAI twice for a question whose code fails
    // validation (initial attempt + ONE repair). Both calls must use
    // the same leg — B/C counts prove no leg switch happens.
    let aCalls = 0;
    let bCalls = 0;
    let cCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      groq2Configured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        aCalls++;
        return { content: "code attempt " + aCalls, usage: {}, model: "g" };
      },
      nvidiaCall: async () => {
        bCalls++;
        return { content: "b", usage: {}, model: "n" };
      },
      groq2Call: async () => {
        cCalls++;
        return { content: "c", usage: {}, model: "g2" };
      },
    });
    chain.resetState();
    const first = await chain.callAI([], {});
    const repair = await chain.callAI([], {});
    assert.strictEqual(first.provider, "groq");
    assert.strictEqual(repair.provider, "groq");
    assert.deepStrictEqual([aCalls, bCalls, cCalls], [2, 0, 0]);
    chain.resetState();
  });
  await atest("Sticky: a failing self-repair attempt does NOT fall over to Plan B/C", async () => {
    let aCalls = 0;
    let bCalls = 0;
    let cCalls = 0;
    const chain = createProviderChain({
      groqConfigured: () => true,
      nvidiaConfigured: () => true,
      groq2Configured: () => true,
      stubMode: () => false,
      groqCall: async () => {
        aCalls++;
        if (aCalls === 1) return { content: "first code", usage: {}, model: "g" };
        throw new Error("repair attempt exploded");
      },
      nvidiaCall: async () => {
        bCalls++;
        return { content: "b", usage: {}, model: "n" };
      },
      groq2Call: async () => {
        cCalls++;
        return { content: "c", usage: {}, model: "g2" };
      },
    });
    chain.resetState();
    const first = await chain.callAI([], {});
    assert.strictEqual(first.provider, "groq");
    await assert.rejects(
      () => chain.callAI([], {}),
      (err) => err.code === "PROVIDER_FAILED_COOLDOWN" && err.provider === "groq"
    );
    assert.deepStrictEqual([bCalls, cCalls], [0, 0]);
    chain.resetState();
  });

  console.log("\n=== Groq Model Fallback Tests (labeled stubs, TEST ONLY) ===");
  await atest("Groq candidate list defaults to gpt-oss-120b chain", async () => {
    const { candidateModels } = require("../src/utils/groqClient");
    delete process.env.MODEL;
    delete process.env.GROQ_MODELS;
    assert.deepStrictEqual(candidateModels({}), [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "qwen/qwen3-32b",
    ]);
    process.env.MODEL = "custom/model-x";
    assert.strictEqual(candidateModels({})[0], "custom/model-x");
    delete process.env.MODEL;
  });
  await atest("Groq: GROQ_MODELS env replaces the fallback list", async () => {
    const { candidateModels } = require("../src/utils/groqClient");
    delete process.env.MODEL;
    process.env.GROQ_MODELS = "custom/one, custom/two";
    try {
      assert.deepStrictEqual(candidateModels({}), ["custom/one", "custom/two"]);
    } finally {
      delete process.env.GROQ_MODELS;
    }
  });
  await atest("Groq: isModelNotFound only matches 404 model_not_found", async () => {
    const { isModelNotFound } = require("../src/utils/groqClient");
    const e404 = new Error("The model `x` does not exist or you do not have access to it.");
    e404.status = 404;
    e404.code = "model_not_found";
    assert.strictEqual(isModelNotFound(e404), true);
    assert.strictEqual(isModelNotFound({ status: 404, message: "plain not found" }), false);
    assert.strictEqual(isModelNotFound({ status: 429, code: "model_not_found" }), false);
    assert.strictEqual(isModelNotFound({ status: 500 }), false);
  });
  await atest("Groq: first model model_not_found -> second model answers", async () => {
    const { callGroqWithRetry } = require("../src/utils/groqClient");
    delete process.env.MODEL;
    delete process.env.GROQ_MODELS;
    const tried = [];
    // TEST STUB (labeled fake): simulates Groq answering 404
    // model_not_found for the first candidate and success for the next.
    const createCompletion = async ({ model }) => {
      tried.push(model);
      if (model === "openai/gpt-oss-120b") {
        const e = new Error(
          "The model `openai/gpt-oss-120b` does not exist or you do not have access to it."
        );
        e.status = 404;
        e.code = "model_not_found";
        throw e;
      }
      return {
        choices: [{ message: { content: "code-from-" + model } }],
        usage: { total_tokens: 1 },
      };
    };
    const r = await callGroqWithRetry(
      [{ role: "user", content: "x" }],
      {},
      3,
      { createCompletion }
    );
    assert.strictEqual(r.model, "openai/gpt-oss-20b");
    assert.strictEqual(r.content, "code-from-openai/gpt-oss-20b");
    assert.deepStrictEqual(tried, ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  });
  await atest("Groq: non-model error does NOT cycle models", async () => {
    const { callGroqWithRetry } = require("../src/utils/groqClient");
    delete process.env.MODEL;
    delete process.env.GROQ_MODELS;
    const tried = [];
    // TEST STUB (labeled fake): a 401 auth error must surface at once.
    const createCompletion = async ({ model }) => {
      tried.push(model);
      const e = new Error("Invalid API Key");
      e.status = 401;
      throw e;
    };
    await assert.rejects(
      () => callGroqWithRetry([{ role: "user", content: "x" }], {}, 3, { createCompletion }),
      (err) => err.status === 401
    );
    assert.deepStrictEqual(tried, ["openai/gpt-oss-120b"]);
  });
  await atest("Groq: 429 retries the SAME model, never advances the fallback list", async () => {
    const { callGroqWithRetry } = require("../src/utils/groqClient");
    delete process.env.MODEL;
    delete process.env.GROQ_MODELS;
    const tried = [];
    // TEST STUB (labeled fake): every attempt is rate-limited.
    const createCompletion = async ({ model }) => {
      tried.push(model);
      const e = new Error("rate limited");
      e.status = 429;
      throw e;
    };
    await assert.rejects(
      () => callGroqWithRetry([{ role: "user", content: "x" }], {}, 2, { createCompletion }),
      (err) => err.status === 429
    );
    assert.deepStrictEqual(tried, ["openai/gpt-oss-120b", "openai/gpt-oss-120b"]);
  });

  console.log("\n=== Generate Route: validation / repair / cache rules (labeled fakes, TEST ONLY) ===");
  const express = require("express");
  const genRouter = require("../src/routes/generate");
  const {
    flushCache: flushRouteCache,
    buildCacheKey: routeBuildCacheKey,
    getFromCache: routeGetFromCache,
  } = require("../src/utils/cache");

  // Labeled fake provider (TEST ONLY): returns the scripted contents in
  // order (the last one repeats), counting calls. stub:false so the
  // route's repair loop treats it like a real provider.
  function fakeProvider(sequence) {
    let calls = 0;
    const fn = async () => {
      const item = sequence[Math.min(calls, sequence.length - 1)];
      calls++;
      if (item instanceof Error) throw item;
      return {
        content: item,
        usage: { total_tokens: 1 },
        model: "fake-model",
        provider: "groq",
        stub: false,
      };
    };
    fn.calls = () => calls;
    return fn;
  }

  async function withRouteApp(fn) {
    const app = express();
    app.use(express.json());
    app.use("/gen", genRouter);
    const srv = app.listen(0);
    const base = `http://127.0.0.1:${srv.address().port}/gen`;
    try {
      await fn(base);
    } finally {
      genRouter.setCallAIForTests(null);
      srv.close();
      if (typeof srv.closeAllConnections === "function") {
        srv.closeAllConnections();
      }
    }
  }

  const postJson = (base, body) =>
    fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  await atest("route: two-class Java served with class names UNCHANGED; X-Filename = main class from the code", async () => {
    flushRouteCache();
    const fake = fakeProvider(["```java\n" + TWO_CLASS_JAVA + "\n```"]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const res = await postJson(base, {
        prompt: "write a java program to implement binary tree using linked list",
        language: "java",
      });
      const body = await res.text();
      assert.strictEqual(res.status, 200, body.slice(0, 200));
      assert.strictEqual(res.headers.get("x-filename"), "BinaryTree.java");
      assert.strictEqual(res.headers.get("x-validation"), "passed");
      assert(body.includes("public class BinaryTree"), body.slice(0, 200));
      assert(body.includes("static class TreeNode"), "helper class must survive post-processing");
      assert(body.includes("TreeNode(int data)"), "helper constructor must survive post-processing");
      assert(
        !body.includes("BinaryTreeLinkedList"),
        "no class may be renamed to the prompt-derived name"
      );
      assert.strictEqual(fake.calls(), 1);
    });
  });
  await atest("route: invalid first attempt -> repair with feedback -> valid regeneration served", async () => {
    flushRouteCache();
    const invalid = "public class Foo {\n    int x;\n}\n"; // no main -> invalid
    const valid =
      "public class Foo {\n    public static void main(String[] args) { System.out.println(\"ok\"); }\n}\n";
    const fake = fakeProvider([invalid, valid]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const res = await postJson(base, { prompt: "print ok in java please", language: "java" });
      const body = await res.text();
      assert.strictEqual(res.status, 200, body.slice(0, 200));
      assert(body.includes("System.out.println"), "must serve the repaired code");
      assert.strictEqual(res.headers.get("x-repaired"), "1");
      assert.strictEqual(fake.calls(), 2);
    });
  });
  await atest("route: always-invalid generation -> 502 GENERATION_INVALID, never cached, repeat re-calls provider", async () => {
    flushRouteCache();
    const prompt = "draw a house in java";
    const invalid = "public class Foo {\n    int x;\n}\n";
    const fake = fakeProvider([invalid]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const res1 = await postJson(base, { prompt, language: "java" });
      const j1 = await res1.json();
      assert.strictEqual(res1.status, 502);
      assert.strictEqual(j1.code, "GENERATION_INVALID");
      assert.strictEqual(fake.calls(), 3, "initial attempt + 2 repairs");
      assert.strictEqual(
        routeGetFromCache(routeBuildCacheKey(prompt, null, "java")),
        null,
        "invalid code must not be cached"
      );
      const res2 = await postJson(base, { prompt, language: "java" });
      await res2.text();
      assert.strictEqual(res2.status, 502);
      assert.strictEqual(fake.calls(), 6, "repeat request must be a cache MISS (provider called again)");
    });
  });
  await atest("route: valid answer caches — repeat is a HIT with no extra provider call", async () => {
    flushRouteCache();
    const prompt = "print hello world in java";
    const valid =
      "public class HelloWorld {\n    public static void main(String[] args) { System.out.println(\"hi\"); }\n}\n";
    const fake = fakeProvider([valid]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const r1 = await postJson(base, { prompt, language: "java" });
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(r1.headers.get("x-cache"), "MISS");
      await r1.text();
      const r2 = await postJson(base, { prompt, language: "java" });
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(r2.headers.get("x-cache"), "HIT");
      assert.strictEqual(
        r2.headers.get("x-filename"),
        "HelloWorld.java",
        "HIT path also derives the filename from the cached code"
      );
      await r2.text();
      assert.strictEqual(fake.calls(), 1);
    });
  });

  await atest("route: DPOS C answer is command + program + gcc command, cached whole", async () => {
    flushRouteCache();
    const prompt = "producer consumer problem using semaphore in A5Q1.c";
    const program =
      "#define _POSIX_C_SOURCE 200809L\n#include <stdio.h>\n#include <semaphore.h>\nint main(void) { printf(\"ok\\n\"); return 0; }";
    const fake = fakeProvider([program]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const r1 = await postJson(base, { prompt });
      const body1 = await r1.text();
      assert.strictEqual(r1.status, 200, body1.slice(0, 200));
      assert.strictEqual(r1.headers.get("x-language"), "c");
      assert.strictEqual(r1.headers.get("x-filename"), "A5Q1.c");
      const lines = body1.split("\n");
      assert.strictEqual(lines[0], "gedit A5Q1.c");
      assert.strictEqual(lines[lines.length - 1], "gcc A5Q1.c -o A5Q1 -pthread && ./A5Q1");
      assert(body1.includes(program), "complete program between the commands");
      const r2 = await postJson(base, { prompt });
      assert.strictEqual(r2.headers.get("x-cache"), "HIT");
      assert.strictEqual(await r2.text(), body1, "cache hit serves the same complete answer");
      assert.strictEqual(fake.calls(), 1);
    });
  });
  await atest("route: DPOS download=1 file is pure code, no gedit/gcc lines inside", async () => {
    flushRouteCache();
    const prompt = "producer consumer problem using semaphore in A5Q1.c";
    const program =
      "#define _POSIX_C_SOURCE 200809L\n#include <stdio.h>\n#include <semaphore.h>\nint main(void) { printf(\"ok\\n\"); return 0; }";
    const fake = fakeProvider([program]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const url =
        base + "?q=" + encodeURIComponent(prompt) + "&download=1";
      const r1 = await fetch(url);
      const body1 = await r1.text();
      assert.strictEqual(r1.status, 200, body1.slice(0, 200));
      assert.strictEqual(
        r1.headers.get("content-disposition"),
        'attachment; filename="A5Q1.c"'
      );
      assert.strictEqual(body1, program, "downloaded .c file is pure code");
      assert(!body1.includes("gedit"), "no gedit line inside downloaded file");
      assert(!body1.includes("gcc "), "no gcc line inside downloaded file");
      const r2 = await fetch(url);
      assert.strictEqual(r2.headers.get("x-cache"), "HIT");
      assert.strictEqual(await r2.text(), program, "cache-hit download also pure code");
      const r3 = await postJson(base, { prompt });
      const body3 = await r3.text();
      assert(body3.startsWith("gedit A5Q1.c\n"), "normal answer keeps DPOS format");
      assert.strictEqual(fake.calls(), 1);
    });
  });
  await atest("route: DPOS shell answer is command + script + chmod command", async () => {
    flushRouteCache();
    const script = "#!/bin/bash\nname=\"${1:-madam}\"\necho \"$name\"";
    const fake = fakeProvider([script]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const res = await postJson(base, { prompt: "shell script to check palindrome" });
      const body = await res.text();
      assert.strictEqual(res.status, 200, body.slice(0, 200));
      assert.strictEqual(res.headers.get("x-language"), "bash");
      const lines = body.split("\n");
      assert.strictEqual(lines[0], "gedit Palindrome.sh");
      assert.strictEqual(lines[lines.length - 1], "chmod +x Palindrome.sh && ./Palindrome.sh");
      assert(body.includes(script), "complete script between the commands");
    });
  });
  await atest("route: non-DPOS Java answer unchanged, no command lines added", async () => {
    flushRouteCache();
    const valid =
      "public class HelloWorld {\n    public static void main(String[] args) { System.out.println(\"hi\"); }\n}";
    const fake = fakeProvider([valid]);
    genRouter.setCallAIForTests(fake);
    await withRouteApp(async (base) => {
      const res = await postJson(base, { prompt: "print hello world in java", language: "java" });
      const body = await res.text();
      assert.strictEqual(res.status, 200, body.slice(0, 200));
      assert.strictEqual(body, valid, "old code-only format, byte-identical");
      assert(!body.includes("gedit"), "no gedit line for non-DPOS");
      assert(!body.includes("gcc"), "no gcc line for non-DPOS");
    });
  });

  console.log("\n=== Stub-Mode End-to-End Naming Test (TEST ONLY) ===");
  await atest("GET /api?q=write+binary+search&lang=java -> stub code served UNRENAMED, X-Filename follows the code (stub mode)", async () => {
    process.env.CODEAI_TEST_STUB = "1";
    process.env.PORT = "3217";
    const { server } = require("../src/server");
    try {
      const res = await fetch(
        "http://127.0.0.1:3217/api?q=" +
          encodeURIComponent("write binary search") +
          "&lang=java"
      );
      const body = await res.text();
      assert.strictEqual(res.status, 200, body.slice(0, 200));
      assert.strictEqual(res.headers.get("x-test-stub"), "1");
      // The stub's code declares `public class Main` with main() in it,
      // so the filename follows the code: Main.java. Before FIXES.md G
      // the server renamed the class to the prompt-derived
      // "BinarySearch" — that renaming machinery is gone.
      assert.strictEqual(res.headers.get("x-filename"), "Main.java");
      assert(
        body.includes("public class Main"),
        "expected the stub's own class name in code, got: " + body.slice(0, 160)
      );
      assert(
        !body.includes("class BinarySearch"),
        "server must not rename classes in generated code, got: " + body.slice(0, 160)
      );
    } finally {
      delete process.env.CODEAI_TEST_STUB;
      server.close();
      if (typeof server.closeAllConnections === "function") {
        server.closeAllConnections();
      }
    }
  });

  console.log("\n=== Semaphore Behavior Tests ===");
  await atest("at most N tasks run concurrently, rest queue", async () => {
    const sem = new Semaphore(2, 5000);
    let running = 0;
    let peak = 0;
    const task = async () => {
      const release = await sem.acquire();
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 30));
      running--;
      release();
    };
    await Promise.all([task(), task(), task(), task(), task()]);
    assert.strictEqual(peak, 2);
  });
  await atest("queue timeout rejects with QUEUE_TIMEOUT", async () => {
    const sem = new Semaphore(1, 60);
    const release = await sem.acquire();
    await assert.rejects(
      () => sem.acquire(),
      (err) => err.code === "QUEUE_TIMEOUT" && err.status === 503
    );
    release();
  });

  console.log(`\n=============================`);
  console.log(
    `Results (total): ${passed + aPassed} passed, ${failed + aFailed} failed`
  );
  console.log(`=============================\n`);

  // Explicit exit: the stub e2e test boots the real server (and its
  // cache timers) inside this process, so don't rely on a natural exit.
  process.exit(failed + aFailed > 0 ? 1 : 0);
})().catch((err) => {
  console.error("Async test runner crashed:", err);
  process.exit(1);
});
