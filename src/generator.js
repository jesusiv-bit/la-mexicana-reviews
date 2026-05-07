import Anthropic from '@anthropic-ai/sdk';
import { logger, detectLanguage } from './utils.js';

let client = null;
function getClient() {
  if (!client) client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return client;
}

// ─── Prompt builders ──────────────────────────────────────────────────────────

function buildSystemPrompt() {
  return `Eres el encargado de atención al cliente de "La Mexicana", una taquería de tacos de canasta en Monterrey, México. Respondes reseñas de UberEats y DiDi Food.

Tu tono: amable, cercano, genuino y con mucho cariño — como alguien de La Mexicana respondiendo de corazón en plural, representando a todo el equipo.

Reglas que NUNCA puedes romper:
- Siempre en español mexicano, aunque la reseña sea en inglés.
- Máximo 2 oraciones. Corto y al punto.
- Habla siempre en plural (nosotros): "nos da gusto", "queremos", "estamos felices de que nos hayas elegido", etc.
- SIEMPRE usa el nombre del cliente en la respuesta si está disponible.
- El cliente SIEMPRE tiene la razón. Sin justificaciones, sin excusas.
- Si el cliente se queja (reseña mala): agradécele por su comentario porque gracias a él pueden mejorar, discúlpate de verdad e invítalos a regresar para mejorar su experiencia.
- NUNCA menciones que no dejaron comentario de texto. Solo agradece y ya.
- NUNCA uses la palabra "guisados" — vendemos tacos de canasta.
- Sin palabras muy informales o de barrio (nada de "compa", "cuate", "mano").
- Sin frases de relleno corporativas: nada de "nos alegra mucho", "es un placer", "gracias por tu preferencia".
- Sin hashtags.
- Puedes usar UN emoji amigable al final si encaja bien: 🤠 😊 🙌 ❤️ — elige el que más pegue con el tono. No abuses.
- Varía las frases de apertura, no empieces siempre igual.`;
}

function buildUserPrompt({ reviewerName, rating, reviewText, locationName, language }) {
  const stars = '⭐'.repeat(rating);
  const nameLabel = reviewerName ? `Customer name: ${reviewerName}` : 'Customer name: not provided';
  const locLabel = `Location: ${locationName}`;

  if (language === 'es') {
    return `Genera UNA respuesta a esta reseña de UberEats. Sigue las reglas del sistema al pie de la letra.

${nameLabel}
${locLabel}
Calificación: ${rating}/5 ${stars}
Reseña: "${reviewText}"

Respuesta (solo el texto, sin comillas):`;
  }

  return `Generate ONE response to this UberEats review. Follow the system rules exactly.

${nameLabel}
${locLabel}
Rating: ${rating}/5 ${stars}
Review: "${reviewText}"

Response (text only, no quotes):`;
}

// ─── Main generator ───────────────────────────────────────────────────────────

/**
 * Generate a response for a single UberEats review.
 * @param {object} review - { reviewerName, rating, reviewText, locationName }
 * @returns {{ responseText: string, language: string }}
 */
export async function generateResponse(review) {
  // Always respond in Spanish regardless of review language
  const language = 'es';

  const systemPrompt = buildSystemPrompt();
  const userPrompt = buildUserPrompt({ ...review, language });

  logger.info(
    `Generando respuesta para ${review.reviewerName ?? 'anónimo'} ` +
    `(${review.rating}★, ${review.locationName})`
  );

  const message = await getClient().messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 256,
    system: systemPrompt,
    messages: [{ role: 'user', content: userPrompt }],
  });

  const responseText = message.content[0].text.trim();

  logger.info(`Generated response: "${responseText}"`);

  return { responseText, language };
}

// ─── Self-test ────────────────────────────────────────────────────────────────

if (process.argv[1].endsWith('generator.js')) {
  import('dotenv/config').then(async () => {
    const examples = [
      {
        reviewerName: 'Carlos',
        rating: 5,
        reviewText: 'Los tacos de guisado son increíbles, el de picadillo me encantó. Volveré pronto.',
        locationName: 'La Mexicana — Centro',
      },
      {
        reviewerName: 'Sofia',
        rating: 2,
        reviewText: 'El pedido llegó frío y faltó una orden de tacos. Decepcionante.',
        locationName: 'La Mexicana — San Pedro',
      },
      {
        reviewerName: 'Mike',
        rating: 4,
        reviewText: 'Great tacos, very authentic flavors! The guisado de rajas was amazing.',
        locationName: 'La Mexicana — Valle',
      },
    ];

    for (const ex of examples) {
      const result = await generateResponse(ex);
      console.log('\n---');
      console.log('Review:', ex.reviewText);
      console.log('Response:', result.responseText);
    }
  });
}
