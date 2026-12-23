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
    p { font-size: 15px; color: #94a3b8; line-height: 1.6; margin-bottom: 24px; }
    .contact-box {
      background: #0b1220;
      border: 1px solid #1e293b;
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 24px;
      text-align: left;
      font-size: 14px;
      color: #cbd5e1;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .contact-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .contact-label { color: #64748b; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; }
    .contact-link { color: #60a5fa; text-decoration: none; font-weight: 600; }
    .contact-link:hover { text-decoration: underline; }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: center;
    }
    .btn {
      display: inline-block;
      background: #2563eb;
      color: #ffffff;
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
      padding: 12px 20px;
      border-radius: 10px;
      transition: background 0.2s;
    }
    .btn:hover { background: #1d4ed8; }
    .btn-ws {
      background: #16a34a;
      color: #ffffff;
    }
    .btn-ws:hover { background: #15803d; }
    .btn-secondary {
      background: #1e293b;
      color: #e2e8f0;
      border: 1px solid #334155;
    }
    .btn-secondary:hover { background: #334155; }
    .footer { margin-top: 28px; font-size: 12px; color: #475569; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Estado 503 · Temporal</span>
    <h1>Sitio temporalmente suspendido</h1>
    <p>Este sitio web no se encuentra disponible en este momento por mantenimiento o revisión administrativa. Si eres el propietario, contáctanos para reactivarlo.</p>
    <div class="contact-box">
      <div class="contact-row">
        <span class="contact-label">Correo</span>
        <a class="contact-link" href="mailto:info@deploycoders.com?cc=deploy.coders@gmail.com&subject=Reactivaci%C3%B3n%20de%20sitio%20web">info@deploycoders.com</a>
      </div>
      <div class="contact-row">
        <span class="contact-label">WhatsApp</span>
        <a class="contact-link" href="https://wa.me/584124811591?text=Hola%2C%20necesito%20informaci%C3%B3n%20para%20reactivar%20mi%20sitio%20web." target="_blank" rel="noopener noreferrer">04124811591</a>
      </div>
    </div>
    <div class="actions">
      <a class="btn btn-ws" href="https://wa.me/584124811591?text=Hola%2C%20necesito%20informaci%C3%B3n%20para%20reactivar%20mi%20sitio%20web." target="_blank" rel="noopener noreferrer">Contactar por WhatsApp</a>
      <a class="btn btn-secondary" href="mailto:info@deploycoders.com?cc=deploy.coders@gmail.com&subject=Reactivaci%C3%B3n%20de%20sitio%20web">Enviar correo</a>
    </div>
    <div class="footer">Gestión técnica · DeployCoders</div>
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
