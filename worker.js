/**
 * Worker « agrireseauonline » — frontal Cloudflare d'AgriRéseau.
 *
 * - Sert le frontend statique (dossier public/) via la liaison ASSETS.
 * - Renvoie toutes les requêtes /api/* vers le service Render
 *   « agrireseau-pro », qui héberge l'application Express + la base Neon.
 *   Les cookies de session (express-session) sont transmis dans les deux
 *   sens, donc la connexion fonctionne à travers le proxy.
 * - Toute autre adresse inconnue renvoie index.html (application
 *   monopage), comme le faisait app.get('*') dans server.js.
 */

const RENDER_ORIGIN = "https://agrireseau-pro.onrender.com";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      const upstream = new URL(url.pathname + url.search, RENDER_ORIGIN);
      const headers = new Headers(request.headers);
      headers.set("host", upstream.host);

      const response = await fetch(upstream, {
        method: request.method,
        headers,
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : request.body,
        redirect: "manual",
      });

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }

    const assetResponse = await env.ASSETS.fetch(request);
    // HTML/CSS/JS/manifest et le service worker lui-même : revalidation
    // systématique, pour qu'une PWA installée détecte la nouvelle version
    // (le service worker fait ensuite du network-first avec repli cache).
    // Les réponses /api/* ci-dessus ne sont pas touchées (cookies, auth).
    if (
      url.pathname === "/" ||
      /\.(?:html|css|js|webmanifest)$/i.test(url.pathname)
    ) {
      const headers = new Headers(assetResponse.headers);
      headers.set("Cache-Control", "no-cache");
      return new Response(assetResponse.body, {
        status: assetResponse.status,
        statusText: assetResponse.statusText,
        headers,
      });
    }
    return assetResponse;
  },
};
