# Stripe integration

## Values to Replace

[Environment template](.env.example). Copy it to `.env` and set these values locally.

| Field | Current example | What to set |
|---|---|---|
| STRIPE_PUBLISHABLE_KEY | pk_test_replace_me | Sandbox publishable key for the embedded form |
| STRIPE_SECRET_KEY | sk_test_replace_me | Secret key from the same Stripe sandbox |
| STRIPE_WEBHOOK_SECRET | whsec_replace_me | Signing secret printed by the local listener or supplied by the deployed endpoint |
| SITE_URL | http://localhost:3000 | Keep for local testing. Use the HTTPS storefront origin in production |
| MAIL_APP_PASSWORD | replace_with_gmail_app_password | App password for the existing order notification account |

The existing one-time payment mode, real RON line items, and return page have no sample placeholders.

## Configured Parameters

[Checkout Session](server.js) and [embedded payment form](public/index.html).

| Parameter | Value |
|---|---|
| ui_mode | form |
| billing_address_collection | auto |
| phone_number_collection.enabled | false |
| automatic_tax.enabled | false |
| submit_type | auto |
| locale | ro |
| saved_payment_method_options.payment_method_save | enabled |
| integration_identifier | custom_embedded_web_0001 |
| Form layout and appearance | expanded layout and the supplied Stripe theme |

## Setup and next steps

1. Run `npm install` from this folder if dependencies are missing. The installed Stripe SDK uses the Dahlia API family.
2. Run `stripe listen --events checkout.session.completed --forward-to localhost:3000/api/stripe/webhook`. Copy the signing secret to your local `.env`. Start the site using the existing project startup command.
3. Place a sandbox card order with `4242 4242 4242 4242`, a future expiry, and any three-digit CVC. Verify the return page, webhook delivery, and order record. Retry delivery to check that the order stays unique. Also verify cash on delivery and closing the card form.
4. To test paid invoices, set `STRIPE_CHECKOUT_INVOICES=true` and check a new paid order in Stripe. Keep it off if Stripe rejects that combination in your account until the compatibility is resolved.
5. Before going live, set the production HTTPS origin, use matching live keys, and register the production webhook. Update products in the existing STEGALS catalog. Confirm payment and track fulfillment in the existing order administration.

The server prices the cart and creates the Session. Stripe.js mounts the payment form, then Stripe returns the shopper to the existing order confirmation route. The signed webhook continues to record paid orders.

This guide is the only new file. [Stripe support](https://support.stripe.com) · [Stripe MCP](https://docs.stripe.com/mcp)
