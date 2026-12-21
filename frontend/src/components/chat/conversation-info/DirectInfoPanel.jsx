import { useState } from "react";
import { Ban, ChevronDown, UserRound, ArrowLeft, Palette } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { resolveAvatarUrl } from "@/utils/avatar";

const PHOTO_PREVIEW = 9;

const avatarOf = (user) =>
    resolveAvatarUrl(user?.avatarUrl) ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(user?.displayName || "U")}&background=random`;

const Section = ({ title, children }) => {
    const [open, setOpen] = useState(true);
    return (
        <div className="border-t">
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                className="flex w-full items-center justify-between px-4 py-3 text-sm font-semibold hover:bg-muted/40"
            >
                {title}
                <ChevronDown className={cn("size-4 transition-transform", !open && "-rotate-90")} />
            </button>
            {open && <div className="px-4 pb-3">{children}</div>}
        </div>
    );
};

const DirectInfoPanel = ({
    chat,
    messages,
    onClose,
    onProfileClick,
    onImageClick,
    directBlockStatus,
    onBlockUser,
    onUnblockUser,
    onThemeClick,
}) => {
    const { t } = useTranslation();
    const [showAllPhotos, setShowAllPhotos] = useState(false);
    const [blockConfirmOpen, setBlockConfirmOpen] = useState(false);
    const [updatingBlock, setUpdatingBlock] = useState(false);
    const photos = [...messages].reverse().filter((message) =>
        message.imgURL && !message.recalledAt && !message.pending
    );
    const shownPhotos = showAllPhotos ? photos : photos.slice(0, PHOTO_PREVIEW);
    const isBlockedByMe = Boolean(directBlockStatus?.blockedByMe);

    const handleConfirmBlock = async () => {
        setUpdatingBlock(true);
        const blocked = await onBlockUser?.(chat.otherUserId);
        setUpdatingBlock(false);
        if (blocked) setBlockConfirmOpen(false);
    };

    const handleUnblock = async () => {
        setUpdatingBlock(true);
        await onUnblockUser?.(chat.otherUserId);
        setUpdatingBlock(false);
    };

    return (
        <aside className="absolute inset-0 z-30 flex flex-col overflow-hidden bg-base-100 md:rounded-2xl xl:static xl:z-auto xl:w-96 xl:shrink-0 xl:border xl:border-base-300 xl:shadow-xs">
            <div className="relative flex h-16 shrink-0 items-center border-b px-4">
                <Button
                    variant="ghost"
                    size="icon"
                    onClick={onClose}
                    title={t("groupInfo.close")}
                    aria-label={t("groupInfo.close")}
                >
                    <ArrowLeft className="size-5" />
                </Button>

                <h2 className="pointer-events-none absolute left-1/2 -translate-x-1/2 text-base font-semibold">
                    {t("groupInfo.title")}
                </h2>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex flex-col items-center px-4 py-6">
                    <img
                        src={avatarOf(chat.otherUser)}
                        alt={chat.name}
                        className="size-24 rounded-full object-cover"
                    />
                    <h3 className="mt-3 max-w-full break-words text-center text-lg font-semibold">{chat.name}</h3>
                    {chat.otherUser?.username && (
                        <p className="text-sm text-muted-foreground">@{chat.otherUser.username}</p>
                    )}
                    <Button
                        variant="secondary"
                        className="mt-4"
                        onClick={() => onProfileClick?.(chat.otherUser)}
                    >
                        <UserRound />
                        {t("directInfo.profile")}
                    </Button>
                    {chat.id && (
                        <Button
                            variant="secondary"
                            className="mt-2"
                            onClick={onThemeClick}
                        >
                            <Palette />
                            {t("theme.title")}
                        </Button>
                    )}
                </div>

                <Section title={t("groupInfo.photos")}>
                    {photos.length === 0 ? (
                        <p className="py-2 text-center text-sm text-muted-foreground">{t("groupInfo.noPhotos")}</p>
                    ) : (
                        <>
                            <div className="grid grid-cols-3 gap-1">
                                {shownPhotos.map((message) => (
                                    <button
                                        key={message.id || message._id}
                                        type="button"
                                        onClick={() => onImageClick?.(message.imgURL)}
                                        className="aspect-square overflow-hidden rounded-md bg-muted"
                                    >
                                        <img
                                            src={message.imgURL}
                                            alt=""
                                            loading="lazy"
                                            className="size-full object-cover transition-opacity hover:opacity-80"
                                        />
                                    </button>
                                ))}
                            </div>
                            {photos.length > PHOTO_PREVIEW && (
                                <Button
                                    variant="secondary"
                                    className="mt-2 w-full"
                                    onClick={() => setShowAllPhotos((value) => !value)}
                                >
                                    {showAllPhotos ? t("groupInfo.showLess") : t("groupInfo.showAll")}
                                </Button>
                            )}
                        </>
                    )}
                </Section>

                <Section title={t("groupInfo.files")}>
                    <p className="py-2 text-center text-sm text-muted-foreground">{t("groupInfo.noFiles")}</p>
                </Section>
            </div>

            <div className="shrink-0 border-t p-4">
                {directBlockStatus ? (
                    <Button
                        variant={isBlockedByMe ? "secondary" : "destructive"}
                        className="w-full"
                        disabled={updatingBlock}
                        onClick={isBlockedByMe ? handleUnblock : () => setBlockConfirmOpen(true)}
                    >
                        <Ban />
                        {isBlockedByMe ? t("directInfo.unblock") : t("directInfo.block")}
                    </Button>
                ) : (
                    <Button variant="secondary" className="w-full" disabled>
                        <Ban />
                        {t("directInfo.loadingStatus")}
                    </Button>
                )}
            </div>

            <Dialog
                open={blockConfirmOpen}
                onOpenChange={(open) => {
                    if (!updatingBlock) setBlockConfirmOpen(open);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t("directInfo.blockTitle")}</DialogTitle>
                        <DialogDescription>
                            {t("directInfo.blockConfirm", { name: chat.name })}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button
                            variant="secondary"
                            disabled={updatingBlock}
                            onClick={() => setBlockConfirmOpen(false)}
                        >
                            {t("common.cancel")}
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={updatingBlock}
                            onClick={handleConfirmBlock}
                        >
                            {updatingBlock ? t("directInfo.blocking") : t("directInfo.block")}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </aside>
    );
};

export default DirectInfoPanel;
