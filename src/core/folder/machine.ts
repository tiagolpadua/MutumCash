import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { MACHINE_FILE } from './constants';
import { readJson, writeFileAtomic } from './fsutil';

export type Machine = {
  machineId: string;
  machineName: string;
};

const machineSchema = z.object({
  machineId: z.string().min(1),
  machineName: z.string(),
});

/**
 * Load persistent machine identity from `userData/machine.json`, creating it
 * with a new UUID when missing or corrupt. `machineName` always reflects `hostname`.
 */
export async function loadMachine(
  userData: string,
  hostname: string,
): Promise<Machine> {
  const filePath = join(userData, MACHINE_FILE);
  const existing = await readJson(filePath, (raw) => {
    const res = machineSchema.safeParse(raw);
    return res.success ? res.data : null;
  });

  if (!existing) {
    const created: Machine = {
      machineId: randomUUID(),
      machineName: hostname,
    };
    await writeFileAtomic(filePath, JSON.stringify(created, null, 2));
    return created;
  }

  const current: Machine = {
    machineId: existing.machineId,
    machineName: hostname,
  };
  if (existing.machineName !== hostname) {
    await writeFileAtomic(filePath, JSON.stringify(current, null, 2));
  }
  return current;
}
