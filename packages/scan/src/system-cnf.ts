/** Region from the third letter of a serial (SCUS, SLES, SLPM, PAPX…). */
const REGION: Record<string, string> = {U: "USA", E: "Europe", P: "Japan", A: "Asia", K: "Korea"};

/**
 * The boot executable's serial in a SYSTEM.CNF ("BOOT = cdrom:\SLUS_006.62;1" → SLUS-00662), with
 * its region.
 */
export function bootSerial(cnf: string): Record<string, string> | null {
  const m = cnf.match(/BOOT\s*=\s*cdrom0?:\\?(?:[^\\;\r\n]*\\)*([A-Z]{4})[_-]?(\d{3})\.?(\d{2})/i);
  if (!m) return null;
  const pre = m[1].toUpperCase();
  const region = REGION[pre[2]];
  return {serial: pre + "-" + m[2] + m[3], ...(region ? {region} : {})};
}
