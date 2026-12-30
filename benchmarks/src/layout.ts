/**
 * Gives each part its own CPU cores, so that they can't take time from each
 * other. With 16 cores or more, there is room for 4 app instances.
 */
export function cpuLayout(cpus: number, memoryBytes: number): Record<string, string> {
  if (cpus < 4) throw new Error(`The benchmark needs 4 CPU cores, and Docker has ${cpus}`);
  const large = cpus >= 16;
  return {
    POSTGRES_BUFFERS: memoryBytes > 20 * 1024 ** 3 ? '4GB' : '1GB',
    ...(large
      ? {
          CPUS_LOAD: '0-2',
          CPUS_MONITORING: '3',
          CPUS_APP_1: '4',
          CPUS_APP_2: '5',
          CPUS_APP_3: '6',
          CPUS_APP_4: '7',
          CPUS_TOOLS: '4-7',
          CPUS_ENGINE: '8-11',
          CPUS_POSTGRES: '12-15',
        }
      : {
          CPUS_LOAD: '0',
          CPUS_MONITORING: '0',
          CPUS_APP_1: '1',
          CPUS_APP_2: '1',
          CPUS_APP_3: '1',
          CPUS_APP_4: '1',
          CPUS_TOOLS: '1',
          CPUS_ENGINE: '2',
          CPUS_POSTGRES: '3',
        }),
  };
}
