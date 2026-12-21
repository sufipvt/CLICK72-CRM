/** The parts of process.stdin / process.stdout the prompt uses, so tests can pass fakes. */
export interface PromptInput {
  setRawMode(raw: boolean): unknown;
  setEncoding(encoding: "utf8"): unknown;
  on(event: "data", listener: (chunk: string) => void): unknown;
  off(event: "data", listener: (chunk: string) => void): unknown;
  resume(): unknown;
  pause(): unknown;
}
export interface PromptOutput {
  write(text: string): unknown;
}

export class PromptCancelled extends Error {
  constructor() {
    super("Cancelled.");
  }
}

/**
 * Reads one line from the terminal without showing it. Raw mode is what stops the echo, and unlike `stty` it
 * also works in Windows cmd and PowerShell.
 */
export function readPassword(label: string, input: PromptInput, output: PromptOutput): Promise<string> {
  return new Promise((resolve, reject) => {
    let typed: string[] = [];

    const finish = (settle: () => void) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      output.write("\n");
      settle();
    };

    const onData = (chunk: string) => {
      // Arrow keys and other escape sequences arrive as one chunk; they are not part of a password.
      if (chunk.startsWith("\u001b")) return;
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish(() => resolve(typed.join("")));
        if (char === "\u0003") return finish(() => reject(new PromptCancelled()));
        if (char === "\u007f" || char === "\b") typed = typed.slice(0, -1);
        else if (char >= " ") typed.push(char);
      }
    };

    output.write(label);
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.on("data", onData);
    input.resume();
  });
}
