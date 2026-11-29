import { createServer } from "node:net";

function checkPort(port) {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen({ host: "127.0.0.1", port, exclusive: true }, () =>
      probe.close(resolve),
    );
  });
}

for (const [port, owner] of [
  [4317, "Если запущен Harbor Player, выберите «Выход» в трее."],
  [5173, "Остановите предыдущий dev-запуск через Ctrl+C."],
]) {
  try {
    await checkPort(port);
  } catch (error) {
    console.error(
      error.code === "EADDRINUSE"
        ? `Порт ${port} уже занят. ${owner}`
        : `Не удалось проверить порт ${port}: ${error.message}`,
    );
    process.exitCode = 1;
  }
}
