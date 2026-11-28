import { useEffect, useState } from "react";
import { Circle, Gamepad2, Grid3X3, Plus, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { gameService } from "@/services/gameService";
import { useSocketStore } from "@/stores/useSocketStore";
import CaroGame from "./CaroGame";
import CaroLobby from "./CaroLobby";
import CaroRoomGame from "./CaroRoomGame";

const GamesPage = ({ room, onExitRoom, onRoomCreated }) => {
    const { t } = useTranslation();
    const [activeScreen, setActiveScreen] = useState("catalog");
    const [creatingRoom, setCreatingRoom] = useState(false);
    const [joiningRoom, setJoiningRoom] = useState(false);
    const [matchingRandom, setMatchingRandom] = useState(false);
    const socket = useSocketStore((state) => state.socket);

    useEffect(() => {
        if (!socket) return undefined;
        const handleMatched = (room) => {
            setMatchingRandom(false);
            onRoomCreated(room);
        };
        socket.on("caro:quick_match_matched", handleMatched);
        return () => socket.off("caro:quick_match_matched", handleMatched);
    }, [socket, onRoomCreated]);

    const startQuickMatch = () => {
        if (!socket?.connected || matchingRandom) return;
        setMatchingRandom(true);
        socket.emit("caro:quick_match_join", (result) => {
            if (!result?.ok) {
                setMatchingRandom(false);
                toast.error(result?.message || t("games.quickMatchFailed"));
            } else if (result.matched && result.room) {
                setMatchingRandom(false);
                onRoomCreated(result.room);
            }
        });
    };

    const cancelQuickMatch = () => {
        if (socket?.connected) {
            socket.emit("caro:quick_match_cancel");
        }
        setMatchingRandom(false);
    };

    const createFriendRoom = async () => {
        if (creatingRoom) return;
        setCreatingRoom(true);
        try {
            const result = await gameService.createCaroRoom();
            onRoomCreated(result.room);
        } catch (error) {
            console.error("Không thể tạo phòng caro:", error);
            toast.error(error.response?.data?.message || t("games.roomCreateFailed"));
        } finally {
            setCreatingRoom(false);
        }
    };

    const joinRoomByCode = async (roomCode) => {
        if (joiningRoom) return;
        setJoiningRoom(true);
        try {
            const result = await gameService.joinCaroRoomByCode(roomCode);
            onRoomCreated(result.room);
        } catch (error) {
            console.error("Không thể tham gia phòng caro:", error);
            toast.error(error.response?.data?.message || t("games.roomJoinFailed"));
        } finally {
            setJoiningRoom(false);
        }
    };

    const isFullscreenGame =
        Boolean(room) ||
        activeScreen === "caro-lobby" ||
        activeScreen === "caro-board";

    return (
        <main
            className={
                isFullscreenGame
                    ? "fixed inset-0 z-[100] h-svh w-screen overflow-y-auto bg-background"
                    : "min-h-0 flex-1 overflow-y-auto bg-background md:rounded-2xl md:border md:border-border/60 md:shadow-xs"
            }
        >
            {room ? (
                <CaroRoomGame room={room} onExit={onExitRoom} />
            ) : activeScreen === "caro-lobby" ? (
                <CaroLobby
                    onBack={() => setActiveScreen("catalog")}
                    onQuickPlay={startQuickMatch}
                    onPlayWithFriend={createFriendRoom}
                    creatingRoom={creatingRoom}
                    onJoinRoom={joinRoomByCode}
                    joiningRoom={joiningRoom}
                    matchingRandom={matchingRandom}
                    onCancelQuickMatch={cancelQuickMatch}
                />
            ) : activeScreen === "caro-board" ? (
                <CaroGame onBack={() => setActiveScreen("caro-lobby")} />
            ) : (
                <div className="mx-auto flex w-full max-w-7xl flex-col gap-7 p-5 sm:p-8">
                    <header className="flex items-start gap-4">
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                            <Gamepad2 className="size-6" />
                        </div>
                        <div>
                            <p className="text-xs font-semibold tracking-[0.18em] text-primary">
                                {t("games.eyebrow")}
                            </p>
                            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
                                {t("games.title")}
                            </h1>
                            <p className="mt-2 text-sm text-muted-foreground sm:text-base">
                                {t("games.description")}
                            </p>
                        </div>
                    </header>

                    <section
                        aria-label={t("games.availableGames")}
                        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
                    >
                        <button
                            type="button"
                            onClick={() => setActiveScreen("caro-lobby")}
                            className="group overflow-hidden rounded-2xl border bg-card text-left shadow-sm transition duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                            <div className="relative aspect-[1.65] overflow-hidden bg-[radial-gradient(ellipse_at_50%_45%,#237d53_0%,#124c3a_53%,#102b30_100%)]">
                                <div className="absolute inset-0 bg-[linear-gradient(135deg,rgba(255,255,255,0.12),transparent_50%,rgba(0,0,0,0.3))]" />
                                <div className="absolute inset-0 flex items-center justify-center">
                                    <div className="grid grid-cols-5 gap-1 rounded-2xl border border-white/15 bg-black/20 p-3 shadow-2xl backdrop-blur-sm transition-transform duration-300 group-hover:scale-105 sm:gap-1.5 sm:p-4">
                                        {Array.from({ length: 25 }, (_, index) => (
                                            <div
                                                key={index}
                                                className="flex size-8 items-center justify-center rounded-lg border border-white/10 bg-white/10 sm:size-10"
                                            >
                                                {[6, 12, 18].includes(index) && (
                                                    <X className="size-5 text-amber-300 drop-shadow sm:size-6" strokeWidth={3} />
                                                )}
                                                {[7, 13].includes(index) && (
                                                    <Circle className="size-5 text-cyan-200 drop-shadow sm:size-6" strokeWidth={3} />
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                                <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 to-transparent" />
                                <div className="absolute bottom-3 left-4 flex items-center gap-2 text-white">
                                    <Grid3X3 className="size-5" />
                                    <span className="text-sm font-semibold">{t("games.caro")}</span>
                                </div>
                                <span className="absolute right-3 top-3 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur">
                                    {t("games.boardGame")}
                                </span>
                            </div>
                            <div className="flex items-center justify-between gap-3 p-4">
                                <div>
                                    <h2 className="font-semibold">{t("games.caro")}</h2>
                                    <p className="mt-1 text-sm text-muted-foreground">
                                        {t("games.caroDescription")}
                                    </p>
                                </div>
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                                    <Plus className="size-5" />
                                </span>
                            </div>
                        </button>
                    </section>
                </div>
            )}
        </main>
    );
};

export default GamesPage;
