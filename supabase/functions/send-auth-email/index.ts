import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ success: false, error: "Only POST requests are allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return jsonResponse({ success: false, error: "Authentication required." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !anonKey) {
      console.error("Missing Supabase URL or anon key in Edge Function environment.");
      return jsonResponse({ success: false, error: "Email service is not configured." }, 200);
    }

    const supabase = createClient(supabaseUrl, anonKey);
    const { data: { user }, error: userError } = await supabase.auth.getUser(authHeader.slice(7));
    if (userError || !user) return jsonResponse({ success: false, error: "Unauthorized user." }, 401);

    let body: { type?: string };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ success: false, error: "Invalid JSON request body." }, 400);
    }
    if (body.type !== "welcome" && body.type !== "login") {
      return jsonResponse({ success: false, error: "Invalid email type." }, 400);
    }

    const userEmail = user.email?.trim().toLowerCase();
    if (!userEmail) return jsonResponse({ success: false, error: "User email is unavailable." }, 200);

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    const fromEmail = Deno.env.get("RESEND_FROM_EMAIL");
    if (!resendApiKey || !fromEmail) {
      console.warn("Welcome/login email skipped: Resend secrets are not configured.");
      return jsonResponse({
        success: false,
        skipped: true,
        reason: "email_provider_not_configured",
        message: "Your account is ready. Email notifications are temporarily unavailable.",
      });
    }

    const metadata = user.user_metadata ?? {};
    const userName = String(metadata.full_name || metadata.name ||
      [metadata.first_name, metadata.last_name].filter(Boolean).join(" ") || "Guest");
    const safeName = escapeHtml(userName);
    const welcome = body.type === "welcome";
    const subject = welcome ? "Welcome to AuraStays" : "New login to your AuraStays account";
    const html = welcome
      ? `<div style="max-width:600px;margin:40px auto;padding:40px;background:#fff;border-radius:16px;font-family:Arial,sans-serif;color:#333"><h1>Welcome to AuraStays, ${safeName}!</h1><p>Thank you for creating your AuraStays account.</p><p>You can now explore beautiful hotels, discover comfortable stays, and manage your bookings.</p><p>Regards,<br><strong>Team AuraStays</strong></p></div>`
      : `<div style="max-width:600px;margin:40px auto;padding:40px;background:#fff;border-radius:16px;font-family:Arial,sans-serif;color:#333"><h1>New login detected</h1><p>Hello ${safeName},</p><p>Your AuraStays account was successfully accessed.</p><p>Login time: ${new Date().toUTCString()}</p><p>If this was not you, please secure your account.</p><p>Regards,<br><strong>Team AuraStays</strong></p></div>`;

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromEmail, to: [userEmail], subject, html }),
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Resend delivery failed:", { status: response.status, result });
      const domainNotVerified = response.status === 403;
      return jsonResponse({
        success: false,
        skipped: true,
        reason: domainNotVerified ? "resend_domain_not_verified_or_test_mode" : "email_delivery_failed",
        providerStatus: response.status,
        message: domainNotVerified
          ? "Your account is ready. Welcome email delivery is disabled until the sender domain is verified in Resend."
          : "Your account is ready, but the email could not be delivered.",
      });
    }

    return jsonResponse({
      success: true,
      skipped: false,
      message: `${body.type} email sent successfully.`,
      emailId: result.id,
    });
  } catch (error) {
    console.error("send-auth-email unexpected error:", error);
    return jsonResponse({
      success: false,
      skipped: true,
      reason: "email_service_error",
      message: "Your account is ready. Email notifications are temporarily unavailable.",
    });
  }
});
