import open from "open";
try {
  const response = await fetch("http://127.0.0.1:5173/api/session", {
    signal: AbortSignal.timeout(1000),
  });
  const data = await response.json();
  if (
    !response.ok ||
    response.headers.get("x-harbor-dev-server") !== "1" ||
    !data.csrf ||
    !Array.isArray(data.capabilities?.writableFormats)
  )
    process.exit(1);
  if (!process.env.HARBOR_PLAYER_NO_OPEN) await open("http://127.0.0.1:5173");
} catch {
  process.exitCode = 1;
}
