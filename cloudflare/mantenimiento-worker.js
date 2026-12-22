// Cloudflare Worker: mantenimiento-clientes
// 1. En Cloudflare Dashboard -> Workers & Pages -> Create Worker -> nombre: mantenimiento-clientes
// 2. Pega este código y haz clic en Deploy.
// 3. El panel asignará/eliminará automáticamente la ruta (*dominio.com/*) al cortar o reactivar.

export default {
  async fetch() {
    const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Sitio en mantenimiento</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0b0f19;
      color: #f8fafc;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .card {
      max-width: 480px;
      width: 100%;
      background: #111827;
      border: 1px solid #1f2937;
      border-radius: 16px;
      padding: 40px 32px;
      text-align: center;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.4);
    }
    .badge {
      display: inline-block;
      background: rgba(59, 130, 246, 0.15);
      color: #60a5fa;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      padding: 6px 12px;
      border-radius: 999px;
      margin-bottom: 20px;
    }
    h1 { font-size: 24px; font-weight: 700; margin-bottom: 12px; }
    p { font-size: 15px; color: #94a3b8; line-height: 1.6; margin-bottom: 28px; }
    .btn {
      display: inline-block;
      background: #2563eb;
      color: #ffffff;
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      padding: 12px 24px;
      border-radius: 10px;
      transition: background 0.2s;
    }
    .btn:hover { background: #1d4ed8; }
    .footer { margin-top: 28px; font-size: 12px; color: #475569; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Estado 503 · Temporal</span>
    <h1>Sitio temporalmente suspendido</h1>
    <p>Este sitio web no se encuentra disponible en este momento por mantenimiento o revisión administrativa. Si eres el propietario, contáctanos para reactivarlo.</p>
    <a class="btn" href="mailto:soporte@tudominio.com">Contactar soporte</a>
    <div class="footer">Gestión técnica · Stackly</div>
  </div>
</body>
</html>`;

    return new Response(html, {
      status: 503,
      headers: {
        "Content-Type": "text/html; charset=UTF-8",
        "Retry-After": "86400",
        "Cache-Control": "no-store",
      },
    });
  },
};
