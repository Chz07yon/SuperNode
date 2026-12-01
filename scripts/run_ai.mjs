import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const winPython = path.join(root, "services", "ai", ".venv", "Scripts", "python.exe");
const posixPython = path.join(root, "services", "ai", ".venv", "bin", "python");

let pythonBin = "python";
if (fs.existsSync(winPython)) {
  pythonBin = winPython;
} else if (fs.existsSync(posixPython)) {
  pythonBin = posixPython;
} else {
  console.warn(
    "[run_ai] Virtualenv not found at services/ai/.venv; falling back to system python."
  );
}

const child = spawn(
  pythonBin,
  ["-m", "uvicorn", "services.ai.main:app", "--host", "0.0.0.0", "--port", "8000"],
  { cwd: root, stdio: "inherit" }
);

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});
