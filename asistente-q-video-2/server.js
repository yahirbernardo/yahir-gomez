import http from "node:http";
import { URL } from "node:url";

const PORT = Number(process.env.PORT || 10000);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const API_SECRET = process.env.API_SECRET || "";

const json = (res, status, data) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": process.env.ALLOWED_ORIGIN || "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, Authorization"
  });
  res.end(JSON.stringify(data, null, 2));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error("El cuerpo supera el límite de 1 MB."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(raw || "{}")); }
      catch { reject(new Error("JSON no válido.")); }
    });
    req.on("error", reject);
  });
}

function identifyVideo(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error("Envía un enlace válido."); }
  if (url.protocol !== "https:") throw new Error("Solo se permiten enlaces HTTPS.");

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0];
    if (!id) throw new Error("No se encontró el ID del vídeo de YouTube.");
    return { platform: "youtube", canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` };
  }
  if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
    const id = url.searchParams.get("v") || url.pathname.match(/\/(?:shorts|embed)\/([^/?]+)/)?.[1];
    if (!id) throw new Error("El enlace de YouTube no contiene un vídeo reconocible.");
    return { platform: "youtube", canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` };
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    if (!url.pathname.includes("/video/") && !url.pathname.startsWith("/@")) {
      throw new Error("El enlace de TikTok no parece corresponder a un vídeo.");
    }
    return { platform: "tiktok", canonicalUrl: url.toString() };
  }
  throw new Error("Por ahora solo aceptamos enlaces de YouTube y TikTok.");
}

async function getMetadata(video) {
  const endpoint = video.platform === "youtube"
    ? `https://www.youtube.com/oembed?url=${encodeURIComponent(video.canonicalUrl)}&format=json`
    : `https://www.tiktok.com/oembed?url=${encodeURIComponent(video.canonicalUrl)}`;

  try {
    const response = await fetch(endpoint, { headers: { "user-agent": "ASISTENTE-Q-VIDEO/2.0" }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) return { available: false, note: `La plataforma no entregó metadatos (HTTP ${response.status}).` };
    const data = await response.json();
    return {
      available: true,
      title: data.title || null,
      author: data.author_name || null,
      authorUrl: data.author_url || null,
      thumbnail: data.thumbnail_url || null,
      provider: data.provider_name || (video.platform === "youtube" ? "YouTube" : "TikTok")
    };
  } catch {
    return { available: false, note: "No se pudieron obtener metadatos públicos de este enlace." };
  }
}

async function analyzeTranscript(transcriptText, metadata) {
  if (!OPENAI_API_KEY) {
    const error = new Error("Falta configurar OPENAI_API_KEY en Render.");
    error.status = 503;
    throw error;
  }

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": `Bearer ${OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      instructions: [
        "Eres ASISTENTE Q VIDEO, un analista de vídeos.",
        "Analiza exclusivamente la transcripción proporcionada; no inventes escenas, frases, autores ni marcas de tiempo.",
        "Responde en español claro y organizado.",
        "Entrega: resumen, temas principales, momentos o frases destacadas (solo si aparecen en el texto), tono general y preguntas que el usuario podría hacer.",
        "Si la transcripción no permite concluir algo, dilo expresamente."
      ].join(" "),
      input: `Metadatos disponibles: ${JSON.stringify(metadata)}\n\nTRANSCRIPCIÓN:\n${transcriptText.slice(0, 60000)}`
    }),
    signal: AbortSignal.timeout(60000)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || `Error de OpenAI (HTTP ${response.status}).`);
    error.status = response.status === 401 ? 502 : 502;
    throw error;
  }

  const outputText = (payload.output || [])
    .filter(item => item.type === "message")
    .flatMap(item => item.content || [])
    .filter(part => part.type === "output_text")
    .map(part => part.text)
    .join("\n")
    .trim();

  if (!outputText) throw new Error("La IA no devolvió texto de análisis.");
  return outputText;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return json(res, 204, {});
  const pathname = new URL(req.url, `http://${req.headers.host || "localhost"}`).pathname;

  if (req.method === "GET" && pathname === "/health") {
    return json(res, 200, { ok: true, service: "ASISTENTE Q VIDEO", version: "2.0.0" });
  }

  if (req.method === "GET" && pathname === "/") {
    return json(res, 200, {
      name: "ASISTENTE Q VIDEO 2.0",
      status: "online",
      endpoints: { health: "GET /health", analyze: "POST /analyze" },
      note: "El análisis de contenido requiere una transcripción accesible."
    });
  }

  if (req.method === "POST" && pathname === "/analyze") {
    if (API_SECRET && req.headers.authorization !== `Bearer ${API_SECRET}`) {
      return json(res, 401, { error: "No autorizado." });
    }

    try {
      const body = await readBody(req);
      if (typeof body.url !== "string" || !body.url.trim()) {
        return json(res, 400, { error: "Falta el campo url." });
      }
      if (body.transcriptText !== undefined && typeof body.transcriptText !== "string") {
        return json(res, 400, { error: "transcriptText debe ser texto." });
      }

      const video = identifyVideo(body.url.trim());
      const metadata = await getMetadata(video);
      const transcriptText = (body.transcriptText || "").trim();

      if (!transcriptText) {
        return json(res, 200, {
          ok: true,
          platform: video.platform,
          url: video.canonicalUrl,
          metadata,
          analysis: null,
          needsTranscript: true,
          message: "Se obtuvieron los datos públicos disponibles. Para analizar lo que se dice o sucede en el vídeo, proporciona una transcripción o una fuente de audio autorizada."
        });
      }

      const analysis = await analyzeTranscript(transcriptText, metadata);
      return json(res, 200, {
        ok: true,
        platform: video.platform,
        url: video.canonicalUrl,
        metadata,
        analysis,
        needsTranscript: false
      });
    } catch (error) {
      return json(res, error.status || 400, { error: error.message || "Error procesando la solicitud." });
    }
  }

  return json(res, 404, { error: "Ruta no encontrada." });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`ASISTENTE Q VIDEO 2.0 escuchando en el puerto ${PORT}`);
});
