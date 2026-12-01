// The demo apps' password, shown on the portfolio only after a Cloudflare Turnstile check, so bots
// that read the page do not collect it. DEMO_PASSWORD and TURNSTILE_SECRET are secrets;
// TURNSTILE_SITE_KEY is public and is written into the page's widget.
async function demoPassword(request, env) {
  if (!env.DEMO_PASSWORD || !env.TURNSTILE_SECRET) return json({ error: 'not_configured' }, 503);
  const { token } = await request.json().catch(() => ({}));
  if (typeof token !== 'string' || !token) return json({ error: 'missing_token' }, 400);

  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) form.append('remoteip', ip);
  const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })
    .then((res) => res.json())
    .catch(() => null);
  if (!result?.success) return json({ error: 'verification_failed' }, 403);
  return json({ password: env.DEMO_PASSWORD }, 200);
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

// Puts the Turnstile site key into the widget, so the HTML in the repo holds no account settings
function withSiteKey(response, env) {
  if (!(response.headers.get('content-type') || '').includes('text/html')) return response;
  return new HTMLRewriter()
    .on('.cf-turnstile', { element: (el) => el.setAttribute('data-sitekey', env.TURNSTILE_SITE_KEY || '') })
    .transform(response);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/demo-password" && request.method === "POST") {
      return demoPassword(request, env);
    }

    if (url.pathname === "/api/visit" && request.method === "POST") {
      try {
        const webhookUrl = env.DISCORD_WEBHOOK_URL;
        if (!webhookUrl) {
          return new Response(JSON.stringify({ status: "webhook_not_configured" }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }

        const userAgent = request.headers.get("user-agent") || "Nieznane";
        const isBot = /bot|crawl|spider|slurp|facebookexternalhit|whatsapp|preview|headlesschrome|bytespider/i.test(userAgent);
        if (isBot) {
          return new Response(JSON.stringify({ status: "ignored_bot" }), {
            headers: { "Content-Type": "application/json" }
          });
        }

        const cf = request.cf || {};
        const city = cf.city || "Nieznane miasto";
        const country = cf.country || "Nieznany kraj";
        const flag = country && country.length === 2
          ? country.toUpperCase().replace(/./g, (char) => String.fromCodePoint(127397 + char.charCodeAt(0)))
          : "🌍";
        const locationStr = `${flag} ${city}, ${country}`;

        let clientData = {};
        try {
          clientData = await request.json();
        } catch (_) {}

        const referrer = clientData.referrer || request.headers.get("referer") || "Bezpośrednie (brak referrer)";
        const path = clientData.path || "/";

        let device = "💻 Komputer";
        if (/iphone|ipad|ipod/i.test(userAgent)) device = "📱 Apple iOS";
        else if (/android/i.test(userAgent)) device = "📱 Android";
        else if (/macintosh|mac os x/i.test(userAgent)) device = "💻 macOS";
        else if (/windows/i.test(userAgent)) device = "💻 Windows";
        else if (/linux/i.test(userAgent)) device = "💻 Linux";

        const payload = {
          username: "Portfolio Tracker",
          embeds: [
            {
              title: "👀 Nowa wizyta na portfolio!",
              color: 0x2563eb,
              fields: [
                { name: "📍 Lokalizacja", value: locationStr, inline: true },
                { name: "💻 Urządzenie", value: device, inline: true },
                { name: "🔗 Źródło (Referrer)", value: referrer.length > 250 ? referrer.substring(0, 247) + "..." : referrer, inline: false },
                { name: "📄 Podstrona", value: `\`${path}\``, inline: true }
              ],
              footer: { text: "Cloudflare Workers • szperlinski-portfolio" },
              timestamp: new Date().toISOString()
            }
          ]
        };

        const discordResponse = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });

        if (!discordResponse.ok) {
          return new Response(JSON.stringify({ status: "discord_error", code: discordResponse.status }), {
            status: 502,
            headers: { "Content-Type": "application/json" }
          });
        }

        return new Response(JSON.stringify({ status: "success" }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ status: "error", message: err.message }), {
          status: 500,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // Serwuj pliki statyczne (index.html, style.css itp.)
    return withSiteKey(await env.ASSETS.fetch(request), env);
  }
};
