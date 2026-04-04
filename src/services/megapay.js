const axios = require("axios");

const INIT_URL = "https://megapay.co.ke/backend/v1/initiatestk";
const STATUS_URL = "https://megapay.co.ke/backend/v1/transactionstatus";

/**
 * @param {object} opts
 * @param {string} opts.apiKey
 * @param {string} opts.email
 * @param {number} opts.amount
 * @param {string} opts.msisdn - 2547XXXXXXXX or 2541XXXXXXXX (Safaricom 07 / 01 series)
 * @param {string} opts.reference - unique merchant reference
 */
async function initiateStk({ apiKey, email, amount, msisdn, reference }) {
  const { data } = await axios.post(
    INIT_URL,
    {
      api_key: apiKey,
      email,
      amount,
      msisdn,
      reference,
    },
    {
      headers: { "Content-Type": "application/json" },
      timeout: 30000,
      validateStatus: () => true,
    }
  );
  return data;
}

/**
 * Attempts to query transaction status by MegaPay transaction_request_id.
 * Exact response shape varies; caller should interpret conservatively.
 *
 * @param {object} opts
 * @param {string} opts.apiKey
 * @param {string} opts.email
 * @param {string} opts.transactionRequestId
 */
async function transactionStatus({ apiKey, email, transactionRequestId }) {
  const { data } = await axios.post(
    STATUS_URL,
    {
      api_key: apiKey,
      email,
      transaction_request_id: transactionRequestId,
    },
    {
      headers: { "Content-Type": "application/json" },
      timeout: 30000,
      validateStatus: () => true,
    }
  );
  return data;
}

module.exports = { initiateStk, transactionStatus };
