import type { Client } from "../types";

/** Fixed sentences said or sent to customers. Anything legally required is written here, never left to a model. */
interface CallLanguage {
  voice: Record<string, unknown>;
  transcriber: Record<string, unknown>;
  /** Says it is an AI, for whom, and that the call is recorded, before anything else. */
  opening: (business: string) => string;
  booked: (when: string, business: string) => string;
}

/** Languages the caller can speak. Voice and transcriber ids are the ones in Vapi's multilingual guide (checked 2026-12-25). */
export const CALL_LANGUAGES: Record<string, CallLanguage> = {
  en: {
    voice: { provider: "vapi", voiceId: "Elliot" },
    transcriber: { provider: "deepgram", model: "nova-3", language: "en" },
    opening: (b) => `Hi, this is an AI assistant calling for ${b}. This call is recorded. Is now an okay time to talk?`,
    booked: (t, b) => `${b}: you are booked for ${t}.`,
  },
  es: {
    voice: { provider: "azure", voiceId: "es-ES-ElviraNeural" },
    transcriber: { provider: "deepgram", model: "nova-3", language: "multi" },
    opening: (b) => `Hola, soy un asistente de inteligencia artificial y llamo de parte de ${b}. Esta llamada se graba. ¿Es buen momento para hablar?`,
    booked: (t, b) => `${b}: su cita es el ${t}.`,
  },
  fr: {
    voice: { provider: "azure", voiceId: "fr-FR-DeniseNeural" },
    transcriber: { provider: "deepgram", model: "nova-3", language: "multi" },
    opening: (b) => `Bonjour, je suis un assistant d'intelligence artificielle et j'appelle de la part de ${b}. Cet appel est enregistré. Est-ce un bon moment pour parler ?`,
    booked: (t, b) => `${b} : votre rendez-vous est fixé au ${t}.`,
  },
};

const STOP_LINE: Record<string, string> = {
  en: "Reply STOP to opt out.",
  es: "Responda STOP para no recibir más mensajes.",
  fr: "Répondez STOP pour ne plus recevoir de messages.",
  de: "Antworten Sie mit STOP, um keine Nachrichten mehr zu erhalten.",
  it: "Rispondi STOP per non ricevere altri messaggi.",
  pt: "Responda STOP para não receber mais mensagens.",
  ar: "أرسل STOP لإيقاف الرسائل.",
};

/** Makes sure a text says who it is from and how to stop it. */
export function finishText(body: string, client: Pick<Client, "name" | "brokerage" | "content_language">): string {
  const text = body.trim();
  const named = [client.name, client.brokerage].some((n) => n && text.toLowerCase().includes(n.toLowerCase()));
  const out = named ? text : `${client.name}: ${text}`;
  return /\bSTOP\b/.test(out) ? out : `${out} ${STOP_LINE[client.content_language] ?? STOP_LINE.en}`;
}

const FOOTER: Record<string, { why: string; stop: string }> = {
  en: { why: "You are getting this because you contacted us or asked to hear from us.", stop: "Unsubscribe" },
  es: { why: "Recibe este mensaje porque nos contactó o pidió recibir noticias nuestras.", stop: "Darse de baja" },
  fr: { why: "Vous recevez ce message parce que vous nous avez contactés ou avez demandé de nos nouvelles.", stop: "Se désabonner" },
  de: { why: "Sie erhalten diese Nachricht, weil Sie uns kontaktiert oder unsere Nachrichten angefordert haben.", stop: "Abmelden" },
  it: { why: "Ricevi questo messaggio perché ci hai contattato o hai chiesto nostre notizie.", stop: "Annulla iscrizione" },
  pt: { why: "Recebe esta mensagem porque nos contactou ou pediu notícias nossas.", stop: "Cancelar subscrição" },
  ar: { why: "تصلك هذه الرسالة لأنك تواصلت معنا أو طلبت أخبارنا.", stop: "إلغاء الاشتراك" },
};
export const emailFooter = (language: string) => FOOTER[language] ?? FOOTER.en;
