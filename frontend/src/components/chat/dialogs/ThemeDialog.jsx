import { useMemo, useState } from "react";
import { Check, LoaderCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "cn";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { CHAT_THEMES, getChatTheme } from "@/constants/chatThemes";

const ThemeDialog = ({
    open,
    onOpenChange,
    currentThemeId,
    onSelect,
}) => {
    const { t } = useTranslation();
    const [category, setCategory] = useState("all");
    const [savingThemeId, setSavingThemeId] = useState(null);
    const [selectedThemeId, setSelectedThemeId] = useState(currentThemeId);

    const categories = useMemo(
        () => ["all", ...new Set(CHAT_THEMES.map((theme) => theme.category))],
        []
    );

    const visibleThemes = category === "all"
        ? CHAT_THEMES
        : CHAT_THEMES.filter((theme) => theme.category === category);

    const selectedTheme = getChatTheme(selectedThemeId);

    const handleOpenChange = (nextOpen) => {
        if (!nextOpen) setSelectedThemeId(currentThemeId);
        onOpenChange(nextOpen);
    };

    const handleConfirm = async () => {
        if (savingThemeId || selectedThemeId === currentThemeId) {
            handleOpenChange(false);
            return;
        }
        setSavingThemeId(selectedThemeId);
        const selected = await onSelect?.(selectedThemeId);
        setSavingThemeId(null);
        if (selected) handleOpenChange(false);
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-4xl">
                <DialogHeader className="border-b px-4 py-3">
                    <DialogTitle>{t("theme.title")}</DialogTitle>
                </DialogHeader>

                <div className="flex gap-2 overflow-x-auto border-b px-4 py-3">
                    {categories.map((item) => (
                        <button
                            key={item}
                            type="button"
                            onClick={() => setCategory(item)}
                            className={cn(
                                "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium",
                                category === item
                                    ? "bg-primary text-primary-foreground"
                                    : "bg-muted text-muted-foreground hover:text-foreground"
                            )}
                        >
                            {t(`theme.categories.${item}`)}
                        </button>
                    ))}
                </div>

                <div className="grid min-h-[480px] grid-cols-[40%_60%]">
                    <div className="max-h-[65vh] overflow-y-auto border-r p-2">
                        {visibleThemes.map((theme) => {
                            const selected = theme.id === selectedThemeId;
                            const saving = theme.id === savingThemeId;
                            return (
                                <button
                                    key={theme.id}
                                    type="button"
                                    disabled={savingThemeId !== null}
                                    onClick={() => setSelectedThemeId(theme.id)}
                                    className={cn(
                                        "flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition",
                                        selected ? "bg-primary/10" : "hover:bg-muted"
                                    )}
                                >
                                    <span
                                        className="size-12 shrink-0 rounded-full bg-cover bg-center"
                                        style={{
                                            backgroundImage: theme.background
                                                ? `url("${theme.background}")`
                                                : undefined,
                                            backgroundColor: theme.background ? undefined : theme.preview,
                                        }}
                                    />
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-semibold">{theme.name}</span>
                                        <span className="block text-xs text-muted-foreground">
                                            {t(`theme.categories.${theme.category}`)}
                                        </span>
                                    </span>
                                    {saving ? (
                                        <LoaderCircle className="size-4 animate-spin text-primary" />
                                    ) : selected ? (
                                        <Check className="size-4 text-primary" />
                                    ) : null}
                                </button>
                            );
                        })}
                    </div>

                    <div className="flex items-center justify-center bg-muted/40 p-5">
                        <div
                            className="flex aspect-[4/5] w-full max-w-[360px] flex-col justify-end gap-2 rounded-2xl bg-cover bg-center p-5 shadow-xl"
                            style={{
                                backgroundImage: selectedTheme.background
                                    ? `url("${selectedTheme.background}")`
                                    : undefined,
                                backgroundColor: selectedTheme.background ? undefined : selectedTheme.preview,
                            }}
                        >
                            <span
                                className="ml-auto max-w-[75%] rounded-2xl px-3 py-2 text-sm"
                                style={{
                                    backgroundColor: selectedTheme.colors.sender,
                                    color: selectedTheme.colors.text,
                                }}
                            >
                                Có rất nhiều chủ đề để bạn lựa chọn...
                            </span>
                            <span
                                className="max-w-[75%] rounded-2xl px-3 py-2 text-sm"
                                style={{
                                    backgroundColor: selectedTheme.colors.receiver,
                                    color: selectedTheme.colors.text,
                                }}
                            >
                                Tin nhắn của bạn bè sẽ tương tự như thế này.
                            </span>
                        </div>
                    </div>
                </div>

                <DialogFooter className="flex-row justify-end">
                    <Button variant="secondary" onClick={() => handleOpenChange(false)}>
                        {t("common.cancel")}
                    </Button>
                    <Button onClick={handleConfirm} disabled={savingThemeId !== null}>
                        {savingThemeId ? (
                            <LoaderCircle className="size-4 animate-spin" />
                        ) : null}
                        {t("theme.select")}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default ThemeDialog;
