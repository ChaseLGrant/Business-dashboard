// Stripe webhook endpoint. Verifies the signature, then records each event ID once (replays are ignored).
// Configure in Stripe → Developers → Webhooks with: charge.succeeded, charge.failed, charge.refunded, charge.dispute.*,
// customer.subscription.created/updated/deleted, invoice.payment_failed.
import { db, withBusiness } from "@/lib/db";
import { handleStripeEvent, verifyStripeSignature } from "@/lib/connectors/stripe";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET; const businessId = process.env.LIVE_BUSINESS_ID;
  if (!secret || !businessId) return new Response("Stripe webhook not configured", { status: 503 });
  const payload = await req.text();
  if (!verifyStripeSignature(payload, req.headers.get("stripe-signature"), secret)) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(payload);
  const result = await withBusiness(db(), "00000000-0000-0000-0000-000000000000", businessId, (tx) => handleStripeEvent(tx, businessId, event));
  return Response.json({ received: true, result });
}
