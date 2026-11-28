/**
 * 重叠段内左机的线性光份额：
 * 重叠段为 x ∈ (rightStart, leftEnd)，左端 100% 线性降到右端 0%；
 * 左机独占区（x ≤ rightStart）为 1，右机独占区（x ≥ leftEnd）为 0。
 * 右机份额 = 1 - 左机份额（右机补足）。
 */
export function leftWeight(x: number, leftEnd: number, rightStart: number): number {
  if (x <= rightStart) return 1;
  if (x >= leftEnd) return 0;
  return 1 - (x - rightStart) / (leftEnd - rightStart);
}
