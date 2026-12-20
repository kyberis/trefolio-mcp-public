import type { PaymentNotice } from "@trefolio/platform";
import type { AppDeps } from "../deps.ts";

/**
 * One log line per received payment (a CloudWatch metric filter counts them) and one email via the notifier.
 * Never inputs. Best-effort: a slow or failing SNS never delays or breaks the paid call for long.
 */
export async function notePayment(deps: AppDeps, tool: string, amount: number, method: PaymentNotice["method"], unit: PaymentNotice["unit"] = "sats") {
  console.log(JSON.stringify({ event: "payment", tool, sats: unit === "sats" ? amount : 0, usdc: unit === "usdc" ? amount : 0, method }));
  if (!deps.notifier) return;
  const notice: PaymentNotice = { at: deps.now().toISOString(), tool, amount, unit, method };
  await Promise.race([
    Promise.resolve().then(() => deps.notifier!.paymentReceived(notice)),
    new Promise((r) => setTimeout(r, 1500)),
  ]).catch((e) => console.error(JSON.stringify({ level: "error", where: "payment_notifier", message: (e as Error).message })));
}
