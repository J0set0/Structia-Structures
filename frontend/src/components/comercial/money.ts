/**
 * Suma exacta de importes (cadenas decimales con hasta 2 decimales) usando enteros BigInt en céntimos.
 * No interviene coma flotante: sirve solo para totalizar listados que el servidor no totaliza.
 */
export function sumMoney(values: (string | null | undefined)[]): string {
  let cents = BigInt(0);
  for (const value of values) {
    if (!value) continue;
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?\d*$/.exec(value.trim());
    if (!match) continue;
    const amount = BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? "").padEnd(2, "0") || "0");
    cents += match[1] ? -amount : amount;
  }
  const negative = cents < BigInt(0);
  const digits = (negative ? -cents : cents).toString().padStart(3, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}
