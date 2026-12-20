/** One line per received payment, no inputs: a CloudWatch metric filter turns it into the owner's payment alert. */
export function logPayment(tool: string, sats: number, method: "l402" | "credits_purchase") {
  console.log(JSON.stringify({ event: "payment", tool, sats, method }));
}
