/** What the payment keys on Settings > Email, SMS and payments mean today. */
export type Payments = { keysSet: boolean; mode: "test" | "live" | null; keyUsable: boolean; beta: boolean };

/** Paying stays off until the keys are saved and the beta ends, so say which. */
export function paymentsStatus(payments: Payments): { on: boolean; text: string } {
  if (!payments.keysSet) return { on: false, text: "Off: add the secret key and webhook signing secret to turn it on." };
  if (!payments.keyUsable) return { on: false, text: "Saved. Payments are set to test-only, so this live key isn't used yet." };
  if (payments.beta) return { on: false, text: "Saved. Nobody is charged while SealSend is in beta." };
  if (payments.mode === "test") return { on: true, text: "On in test mode: checkouts work, but no real money is taken." };
  return { on: true, text: "On: SealSend can take payments." };
}

