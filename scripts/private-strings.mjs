// The private strings that must never reach a tracked file: a tool name, a
// machine path, a name of my own vault.
//
// One list, three callers: the suite test, the release preflight and the pre-push
// hook. A second copy is how a check quietly stops checking what its sibling does.
//
// Paths are matched case-sensitively. "Arrow/Home/End" in a commit message is a
// keyboard sequence, not a home directory, and a gate that blocks good work gets
// switched off.

export const RULES = [
  { pieces: ["her", "mes"], ci: true },            // tool name
  { pieces: ["/ho", "me/"], ci: false },           // machine path, POSIX
  { pieces: ["/Us", "ers/"], ci: false },          // machine path, macOS
  { pieces: ["C:\\", "Users\\"], ci: false },      // machine path, Windows
  { pieces: ["vault", "-dev"], ci: true },         // test vault
  { pieces: ["vault", "-demo"], ci: true },        // test vault
  { pieces: ['vault: "', "Hugo", '"'], ci: true }, // the owner's own vault
].map((r) => ({ text: r.pieces.join(""), ci: r.ci }));

export const BANNED = RULES.map((r) => r.text);

export const SKIP_FILES = new Set([
  "package-lock.json",
  "scripts/private-strings.mjs",
  "tests/no-private-strings.test.mjs",
]);
export const SKIP_DIRS = [".git/", "node_modules/", ".worktrees/", "vendor/"];
export const BINARY = /\.(png|jpg|jpeg|gif|webp|tgz|zip|ico|woff2?|ttf|mp4)$/i;

// Every banned string found in one line of text.
export function bannedIn(line) {
  const low = line.toLowerCase();
  return RULES.filter((r) => (r.ci ? low.includes(r.text.toLowerCase()) : line.includes(r.text))).map(
    (r) => r.text,
  );
}
