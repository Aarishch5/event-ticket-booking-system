export function getConfig(env: NodeJS.ProcessEnv = process.env) {
  const portValue = env.PORT ?? '3000';
  const port = Number(portValue);

  if (
    !/^\d+$/.test(portValue) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  return { port };
}
