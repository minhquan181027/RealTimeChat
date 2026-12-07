const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = process.env.GROQ_MODEL || "openai/gpt-oss-20b";

export const callGroqBatch = async (text, targetLangs, signal) => {
    const startedAt = Date.now();

    if (!process.env.GROQ_API_KEY) {
        throw new Error("Thiếu GROQ_API_KEY");
    }

    if (!targetLangs?.length) {
        return { sourceLang: null, translations: {} };
    }

    // Tạo schema động cho từng ngôn ngữ đích để tận dụng strict: true của Groq
    const translationProperties = {};
    for (const lang of targetLangs) {
        translationProperties[lang] = { type: "string" };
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
You are a professional multilingual chat translator.

Detect the source language of the user's message and translate it into ALL requested target languages.

Rules:
- Preserve the original meaning and all important details.
- Understand slang, abbreviations, texting language and context.
- Use natural, conversational language like a native speaker.
- Preserve the original tone, emotions, sarcasm and politeness level.
- Never add, omit or invent information.
- Avoid literal translations when they sound unnatural.
- If a target language matches the detected source language, simply copy the original text for that key.

Return valid JSON containing:
- sourceLang: ISO 639-1 code of the original language (e.g., "vi", "en", "ja")
- translations: object mapping each requested target language code to its translated text

Return JSON only.
                    `.trim(),
                },
                {
                    role: "user",
                    content: `Target languages: ${targetLangs.join(", ")}\n\nText:\n${text}`,
                },
            ],
            temperature: 0.2,
            max_tokens: 2048,
            response_format: {
                type: "json_schema",
                json_schema: {
                    name: "batch_translation_result",
                    strict: true,
                    schema: {
                        type: "object",
                        properties: {
                            sourceLang: {
                                type: "string",
                            },
                            translations: {
                                type: "object",
                                properties: translationProperties,
                                required: targetLangs,
                                additionalProperties: false,
                            },
                        },
                        required: ["sourceLang", "translations"],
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
    const choice = data.choices?.[0];

    if (choice?.finish_reason === "length") {
        throw new Error("Groq hết token đầu ra, bản dịch có thể bị cắt.");
    }

    const content = choice?.message?.content;

    if (!content) {
        throw new Error("Groq trả về nội dung rỗng");
    }

    let parsed;
    try {
        parsed = JSON.parse(content);
    } catch {
        throw new Error("Groq trả về JSON không hợp lệ");
    }

    const sourceLang = parsed.sourceLang?.trim().toLowerCase() || null;
    const rawTranslations = parsed.translations || {};
    const translations = {};

    for (const lang of targetLangs) {
        const translatedText = rawTranslations[lang]?.trim();
        // Bỏ qua nếu rỗng hoặc trùng với ngôn ngữ gốc
        if (translatedText && lang !== sourceLang) {
            translations[lang] = translatedText;
        }
    }

    if (!Object.keys(translations).length && sourceLang && !targetLangs.includes(sourceLang)) {
        throw new Error("Groq không trả về bản dịch hợp lệ");
    }

    console.log(
        `⚡ [GROQ API] ${Date.now() - startedAt}ms | [${targetLangs.join(", ")}] | ${text.length} chars`
    );

    return {
        sourceLang,
        translations,
    };
};