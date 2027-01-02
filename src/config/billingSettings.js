// Private Cloudflare Worker variables supply bank-transfer instructions.
// Keep bank account details out of this public source repository.
export const BILLING_SETTINGS = Object.freeze({
  bankName: process.env.BILLING_BANK_NAME || '',
  accountName: process.env.BILLING_ACCOUNT_NAME || '',
  accountNumber: process.env.BILLING_ACCOUNT_NUMBER || '',
  whatsappNumber: process.env.BILLING_WHATSAPP_NUMBER || '',
});
