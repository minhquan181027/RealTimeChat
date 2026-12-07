
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";

export const callGroq = async (text, to, signal) => {
    const startedAt = Date.now();

    if (!process.env.GROQ_API_KEY) {
        throw new Error("Thiếu GROQ_API_KEY");
    }

    const res = await fetch(GROQ_ENDPOINT, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            model: GROQ_MODEL,
            messages: [
                {
                    role: "system",
                    content: `
      You are a professional translation engine.

      Translate the user's text into the requested target language.

      Detect the source language.

      Return:
      - translation: the translated text
      - sourceLang: ISO 639-1 language code of the source language

      Do not explain.
      Do not add comments.
    `,
                },
                {
                    role: "user",
                    content: `Target language: ${to}\n\nText:\n${text}`,
                },
            ],
            temperature: 0.2,
            max_tokens: 2048,
            response_format: {
                type: "json_schema",
                json_schema: {
                    name: "translation_result",
                    strict: true,
                    schema: {
                        type: "object",
                        properties: {
                            translation: {
                                type: "string",
                            },
                            sourceLang: {
                                type: "string",
                            },
                        },
                        required: ["translation", "sourceLang"],
                        additionalProperties: false,
                    },
                },
            },
        }),
        signal,
    });

    if (!res.ok) {
        const detail = await res.text();
        throw new Error(`Groq API ${res.status}: ${detail}`);
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;

    if (!content) {
        throw new Error("Groq trả về nội dung rỗng");
    }

    let parsed;

    try {
        parsed = JSON.parse(content);
    } catch {
        throw new Error("Groq trả về JSON không hợp lệ");
    }

    const translatedText = parsed.translation?.trim();

    if (!translatedText) {
        throw new Error("Groq không trả về bản dịch");
    }

    console.log(
        `⚡ [GROQ API] ${Date.now() - startedAt}ms | ${to} | ${text.length} chars`
    );

    return {
        text: translatedText,
        sourceLang: parsed.sourceLang?.toLowerCase() || null,
    };
};
