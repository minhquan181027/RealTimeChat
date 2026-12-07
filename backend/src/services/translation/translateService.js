import Message from "../../models/Message.js";
import User from "../../models/User.js";
import { getIO } from "../../socket/index.js";
import { createHash } from "node:crypto";
import redis from "../../libs/redis.js";
import { STATIC_DICTIONARY } from "../../constants/staticDictionary.js";
import { callGroqBatch } from "./providers/groq.js";

const CACHE_TTL = 60 * 60 * 24 * 30; // 30 ngày
const USER_PREF_TTL = 60 * 60 * 6; // 6 tiếng cache cài đặt user

const createCacheKey = (lang, text) => {
    const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
    const hash = createHash("sha256").update(normalized).digest("hex");
    return `translation:groq:v1:${lang}:${hash}`;
};

const normalizeForStatic = (text) =>
    text.trim().toLowerCase().replace(/[!?.~,]+$/g, "").replace(/\s+/g, " ");

const saveCachedTranslation = async (lang, text, value) => {
    if (!redis.isReady) return;
    try {
        const key = createCacheKey(lang, text);
        await redis.set(key, JSON.stringify(value), { EX: CACHE_TTL });
    } catch (error) {
        console.error("Redis SET error:", error.message);
    }
};

export const shouldTranslate = (text) => {
    if (!text) return false;
    const s = text.trim();

    // [TỐI ƯU 3] Nếu nằm trong từ điển tĩnh (kể cả từ viết tắt như "ok", "ko", "dc") -> Cho phép dịch luôn
    if (STATIC_DICTIONARY[normalizeForStatic(s)]) return true;

    // 1. Độ dài: Quá ngắn hoặc quá dài thì bỏ qua
    if ([...s].length < 2 || s.length > 1000) return false;

    // 2. Bỏ qua nếu chỉ có link
    if (/^(https?:\/\/\S+\s*)+$/i.test(s)) return false;

    // 3. Phải có chứa chữ cái
    if (!/\p{L}/u.test(s)) return false;

    // 4. Chống spam ký tự lặp lại 4 lần liên tiếp
    if (/(.)\1{3,}/u.test(s)) return false;

    // Bỏ qua kiểm tra nguyên âm với hệ chữ tượng hình / không phải Latin (Nhật, Hàn, Ả Rập...)
    const hasNonLatinLetter = [...s].some(
        (character) => /\p{L}/u.test(character) && !/\p{Script=Latin}/u.test(character)
    );
    if (hasNonLatinLetter) return true;

    // 5. Chống gõ bậy (không có nguyên âm)
    const vowelRegex = /[aeiouyàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/i;
    if (!vowelRegex.test(s)) return false;

    // 6. Chống gõ bậy (tỉ lệ nguyên âm < 20%)
    const letters = s.replace(/[^a-zA-ZÀ-ỹ]/g, "");
    const vowels = s.match(/[aeiouyàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/gi) || [];
    if (letters.length > 4 && vowels.length / letters.length < 0.2) {
        return false;
    }

    return true;
};

// [TỐI ƯU 2] Lấy cài đặt user (language, autoTranslate) ưu tiên từ Redis trước khi chạm vào MongoDB
const getUsersTranslationPrefs = async (userIds) => {
    if (!userIds.length) return [];

    const stringIds = userIds.map((id) => id.toString());
    const prefsMap = new Map();
    const missingIds = [];

    if (redis.isReady) {
        try {
            const keys = stringIds.map((id) => `user:trans_pref:${id}`);
            const cached = await redis.mGet(keys);

            stringIds.forEach((id, idx) => {
                if (cached[idx]) {
                    prefsMap.set(id, JSON.parse(cached[idx]));
                } else {
                    missingIds.push(id);
                }
            });
        } catch (err) {
            console.error("Redis MGET user prefs error:", err.message);
            missingIds.push(...stringIds);
        }
    } else {
        missingIds.push(...stringIds);
    }

    // Query MongoDB cho những user chưa có trong Redis
    if (missingIds.length) {
        const dbUsers = await User.find({ _id: { $in: missingIds } })
            .select("_id language autoTranslate")
            .lean();

        const pipeline = redis.isReady ? redis.multi() : null;

        dbUsers.forEach((u) => {
            const id = u._id.toString();
            const pref = {
                _id: id,
                language: u.language || "vi",
                autoTranslate: u.autoTranslate !== false,
            };
            prefsMap.set(id, pref);

            if (pipeline) {
                pipeline.set(`user:trans_pref:${id}`, JSON.stringify(pref), { EX: USER_PREF_TTL });
            }
        });

        if (pipeline) {
            pipeline.exec().catch((err) => console.error("Redis pipeline user prefs error:", err.message));
        }
    }

    return Array.from(prefsMap.values());
};

// Nhớ gọi hàm này ở API cập nhật Profile/Settings của User khi họ đổi ngôn ngữ hoặc bật/tắt autoTranslate
export const invalidateUserTranslationPref = async (userId) => {
    if (!redis.isReady) return;
    await redis.del(`user:trans_pref:${userId.toString()}`).catch(() => { });
};

export const translateText = async (text, targets) => {
    const result = {
        sourceLang: null,
        translations: {},
    };

    // [TỐI ƯU 3] Đảm bảo mọi nơi gọi translateText đều được lọc rác
    if (!targets.length || !shouldTranslate(text)) return result;

    // 0. Kiểm tra từ điển tĩnh trên RAM
    const staticKey = normalizeForStatic(text);
    const staticEntry = STATIC_DICTIONARY[staticKey];
    const missingAfterStatic = [];

    for (const to of targets) {
        if (staticEntry && staticEntry[to]) {
            result.sourceLang = staticEntry.sourceLang;
            result.translations[to] = staticEntry[to];
            console.log(`⚡ [STATIC HIT] "${text}" -> ${to}`);
        } else {
            missingAfterStatic.push(to);
        }
    }

    if (!missingAfterStatic.length) {
        if (result.sourceLang) delete result.translations[result.sourceLang];
        return result;
    }

    // 1. Kiểm tra Redis bằng mGet
    const missingAfterRedis = [];
    if (redis.isReady) {
        try {
            const keys = missingAfterStatic.map((to) => createCacheKey(to, text));
            const cachedValues = await redis.mGet(keys);

            missingAfterStatic.forEach((to, idx) => {
                const raw = cachedValues[idx];
                if (raw) {
                    const hit = JSON.parse(raw);
                    result.sourceLang = hit.sourceLang || result.sourceLang;
                    result.translations[to] = hit.text;
                    console.log(`🟢 [REDIS HIT] "${text}" -> ${to}`);
                } else {
                    missingAfterRedis.push(to);
                }
            });
        } catch (error) {
            console.error("Redis MGET error:", error.message);
            missingAfterRedis.push(...missingAfterStatic);
        }
    } else {
        missingAfterRedis.push(...missingAfterStatic);
    }

    // 2. [TỐI ƯU 4] Gọi Groq 1 lần duy nhất cho tất cả ngôn ngữ còn thiếu (Batch JSON)
    if (missingAfterRedis.length) {
        const ctrl = new AbortController();
        const startedAt = Date.now();
        const timer = setTimeout(() => ctrl.abort(), 10_000);

        try {
            const batchRes = await callGroqBatch(text, missingAfterRedis, ctrl.signal);
            result.sourceLang = batchRes.sourceLang || result.sourceLang;

            const cachePromises = [];
            for (const to of missingAfterRedis) {
                const translatedText = batchRes.translations?.[to];
                if (translatedText) {
                    result.translations[to] = translatedText;
                    cachePromises.push(
                        saveCachedTranslation(to, text, {
                            text: translatedText,
                            sourceLang: result.sourceLang,
                        })
                    );
                }
            }

            // Dùng allSettled để lưu cache không bao giờ làm sập luồng chính
            await Promise.allSettled(cachePromises);
            console.log(`⚡ [GROQ BATCH] (${missingAfterRedis.join(",")}) ${Date.now() - startedAt}ms`);
        } catch (err) {
            console.error("Lỗi gọi Groq Batch:", err.message);
        } finally {
            clearTimeout(timer);
        }
    }

    // Bỏ qua nếu ngôn ngữ đích trùng với ngôn ngữ thực tế của tin nhắn
    if (result.sourceLang) {
        delete result.translations[result.sourceLang];
    }

    return result;
};

// Chạy nền: không await ở nơi gọi để việc gửi tin không bị chậm
export const translateForRecipients = async (conversation, message, sender) => {
    try {
        if (message.type !== "text" || !shouldTranslate(message.content)) return;

        const senderId = sender._id.toString();
        const ids = conversation.participants
            .filter((p) => p.userId.toString() !== senderId && p.status !== "declined")
            .map((p) => p.userId);

        if (!ids.length) return;

        // [TỐI ƯU 2] Lấy pref từ Redis/DB
        const users = await getUsersTranslationPrefs(ids);

        // [TỐI ƯU 1] Bỏ điều kiện (u.language !== senderLang) để xử lý trường hợp
        // user người Việt nhưng lại gõ tin nhắn bằng tiếng Anh/Nhật...
        const wanted = users.filter((u) => u.autoTranslate);

        const targets = [...new Set(wanted.map((u) => u.language))];
        if (!targets.length) return;

        const { sourceLang, translations } = await translateText(message.content, targets);
        const langs = Object.keys(translations);
        if (!langs.length) return;

        const $set = {};
        if (sourceLang) $set.sourceLang = sourceLang;
        langs.forEach((l) => {
            $set[`translations.${l}`] = translations[l];
        });
        await Message.updateOne({ _id: message._id }, { $set });

        const io = getIO();
        wanted.forEach((u) => {
            const translatedText = translations[u.language];
            if (!translatedText) return;

            // [TỐI ƯU 5] Chỉ emit socket nếu user đang có kết nối (online trong room)
            const room = io.sockets.adapter.rooms.get(u._id);
            if (!room || room.size === 0) return;

            io.to(u._id).emit("message_translated", {
                conversationId: conversation._id.toString(),
                messageId: message._id.toString(),
                lang: u.language,
                text: translatedText,
                sourceLang,
            });
        });
    } catch (err) {
        console.error("Lỗi dịch tin nhắn:", err);
    }
};