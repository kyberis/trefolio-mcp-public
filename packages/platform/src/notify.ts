import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";

/** What the owner is told about a payment. Never inputs, client ids or payment hashes. */
export interface PaymentNotice {
  at: string;
  tool: string;
  amount: number;
  unit: "sats" | "usdc";
  method: "l402" | "credits_purchase" | "x402";
}

export interface PaymentNotifier {
  paymentReceived(n: PaymentNotice): Promise<void>;
}

export function paymentEmail(n: PaymentNotice) {
  const amount = n.unit === "sats" ? `${n.amount} sats` : `${n.amount} USDC`;
  return {
    subject: `trefolio: pago recibido ${amount} (${n.tool})`,
    message: [`Pago recibido en trefolio MCP.`, ``, `Herramienta: ${n.tool}`, `Monto: ${amount}`, `Método: ${n.method}`, `Fecha (UTC): ${n.at}`, ``, `Detalle en el backend, sección Pagos.`].join("\n"),
  };
}

/** Publishes one email per payment to an SNS topic (subscribers confirm their address once). */
export class SnsPaymentNotifier implements PaymentNotifier {
  private client: SNSClient;
  constructor(private topicArn: string, region?: string) {
    this.client = new SNSClient({ region: region ?? process.env.AWS_REGION ?? "eu-west-1" });
  }
  async paymentReceived(n: PaymentNotice) {
    const { subject, message } = paymentEmail(n);
    await this.client.send(new PublishCommand({ TopicArn: this.topicArn, Subject: subject.slice(0, 100), Message: message }));
  }
}
