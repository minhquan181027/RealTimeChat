import { useCallback, useEffect, useMemo, useState } from "react";
import {
    ArrowLeft,
    Check,
    Circle,
    Copy,
    DoorOpen,
    Gamepad2,
    LoaderCircle,
    Search,
    Trophy,
    UsersRound,
    X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { gameService } from "@/services/gameService";
import { useAuthStore } from "@/stores/useAuthStore";
import { useFriendStore } from "@/stores/useFriendStore";
import { useSocketStore } from "@/stores/useSocketStore";
import { resolveAvatarUrl } from "@/utils/avatar";

const BOARD_SIZE = 15;

const CaroPlayer = ({ participant, mark, isConnected, isActive, fallbackName }) => (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-amber-100/25 bg-[#492909]/95 px-3 py-2 text-white shadow-[0_6px_18px_rgba(0,0,0,0.28)] sm:min-w-64 sm:px-4">
        <div className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-amber-200 bg-white text-amber-900 shadow-md">
            {participant?.avatarUrl
                ? <img src={resolveAvatarUrl(participant.avatarUrl)} alt="" className="size-full object-cover" />
                : mark === "X"
                    ? <X className="size-7 text-lime-600" strokeWidth={3} />
                    : <Circle className="size-7 text-red-600" strokeWidth={3} />}
        </div>
        <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold">{participant?.displayName || fallbackName}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-amber-100/80">
                <span className={`size-1.5 rounded-full ${isConnected ? "bg-lime-400" : "bg-white/35"}`} />
                {isConnected ? mark : fallbackName}
            </p>
        </div>
        <span className={`text-2xl font-black ${mark === "X" ? "text-lime-400" : "text-red-400"} ${isActive ? "scale-110" : ""}`}>
            {mark}
        </span>
    </div>
);

const CaroRoomGame = ({ room, onExit }) => {
    const { t } = useTranslation();
    const currentUser = useAuthStore((state) => state.user);
    const socket = useSocketStore((state) => state.socket);
    const friends = useFriendStore((state) => state.friends);
    const friendsLoaded = useFriendStore((state) => state.friendsLoaded);
    const friendsLoading = useFriendStore((state) => state.loading);
    const fetchFriends = useFriendStore((state) => state.fetchFriends);
    const [roomState, setRoomState] = useState(room);
    const [movePending, setMovePending] = useState(false);
    const [startPending, setStartPending] = useState(false);
    const [connected, setConnected] = useState(Boolean(socket?.connected));
    const [roomJoined, setRoomJoined] = useState(false);
    const [friendDialogOpen, setFriendDialogOpen] = useState(false);
    const [friendSearch, setFriendSearch] = useState("");
    const [sendingFriendId, setSendingFriendId] = useState(null);
    const [leaving, setLeaving] = useState(false);
    const [clockNow, setClockNow] = useState(0);
    const [serverOffset, setServerOffset] = useState(0);
    const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
    const [rematchPending, setRematchPending] = useState(false);

    const syncClock = useCallback((roomPayload) => {
        if (!Number.isFinite(roomPayload?.serverNow)) return;
        const offset = roomPayload.serverNow - Date.now();
        setServerOffset(offset);
        setClockNow(Date.now() + offset);
    }, []);

    useEffect(() => {
        if (!socket || !room?._id) return undefined;

        const joinRoom = () => {
            setConnected(true);
            setRoomJoined(false);
            socket.emit("caro:join", { roomId: room._id }, (result) => {
                if (!result?.ok) {
                    toast.error(result?.message || t("games.roomJoinFailed"));
                    return;
                }
                if (result.room) setRoomState(result.room);
                syncClock(result.room);
                setRoomJoined(true);
            });
        };
        const handleConnect = () => joinRoom();
        const handleDisconnect = () => {
            setConnected(false);
            setRoomJoined(false);
            setMovePending(false);
            setStartPending(false);
        };
        const handleRoomState = (nextRoom) => {
            if (nextRoom._id !== room._id) return;
            setRoomState((previous) => ({
                ...previous,
                ...nextRoom,
                readyPlayers: nextRoom.readyPlayers || previous.readyPlayers,
            }));
            syncClock(nextRoom);
            setMovePending(false);
            setStartPending(false);
        };
        const handleRoomCancelled = () => {
            toast.info(t("games.roomCancelled"));
            onExit();
        };
        const handleRandomOpponentLeft = ({ leftPlayerName }) => {
            if (leftPlayerName) {
                toast.info(t("games.randomOpponentLeft", { name: leftPlayerName }));
            }
        };

        socket.on("connect", handleConnect);
        socket.on("disconnect", handleDisconnect);
        socket.on("caro:state", handleRoomState);
        socket.on("caro:room_cancelled", handleRoomCancelled);
        socket.on("caro:random_opponent_left", handleRandomOpponentLeft);
        if (socket.connected) joinRoom();

        return () => {
            socket.off("connect", handleConnect);
            socket.off("disconnect", handleDisconnect);
            socket.off("caro:state", handleRoomState);
            socket.off("caro:room_cancelled", handleRoomCancelled);
            socket.off("caro:random_opponent_left", handleRandomOpponentLeft);
            if (socket.connected) socket.emit("caro:leave", { roomId: room._id });
        };
    }, [socket, room?._id, syncClock, t]);

    useEffect(() => {
        if (friendDialogOpen && !friendsLoaded) fetchFriends();
    }, [friendDialogOpen, friendsLoaded, fetchFriends]);

    useEffect(() => {
        const tickMs = roomState.status === "playing" && roomState.startsAt
            ? 100
            : roomState.status === "invited" && roomState.inviteExpiresAt
                ? 1000
                : null;
        if (!tickMs) return undefined;
        const stopAt = roomState.status === "playing"
            ? roomState.turnDeadlineAt
                ? new Date(roomState.turnDeadlineAt).getTime()
                : new Date(roomState.startsAt).getTime()
            : new Date(roomState.inviteExpiresAt).getTime();
        const timer = window.setInterval(() => {
            const now = Date.now() + serverOffset;
            setClockNow(now);
            if (now >= stopAt) window.clearInterval(timer);
        }, tickMs);
        return () => window.clearInterval(timer);
    }, [roomState.status, roomState.startsAt, roomState.turnDeadlineAt, roomState.inviteExpiresAt, serverOffset]);

    const host = roomState.host || room.host;
    const invitee = roomState.invitee || null;
    const userId = currentUser?._id?.toString();
    const hostId = host?._id?.toString();
    const inviteeId = invitee?._id?.toString();
    const isHost = userId === hostId;
    const playerMark = isHost ? "X" : userId === inviteeId ? "O" : null;
    const readyPlayers = roomState.readyPlayers || {};
    const invitationExpired = roomState.status === "invited" &&
        roomState.inviteExpiresAt &&
        new Date(roomState.inviteExpiresAt).getTime() <= clockNow;
    const hasBothPlayers = Boolean(inviteeId && !invitationExpired);
    const bothConnected = Boolean(readyPlayers.host && readyPlayers.invitee);
    const startsAtTime = roomState.startsAt ? new Date(roomState.startsAt).getTime() : 0;
    const countdown = clockNow > 0 && startsAtTime > clockNow
        ? Math.ceil((startsAtTime - clockNow) / 1000)
        : 0;
    const hasStarted = !startsAtTime || (clockNow > 0 && clockNow >= startsAtTime);
    const turnDeadlineTime = roomState.turnDeadlineAt
        ? new Date(roomState.turnDeadlineAt).getTime()
        : 0;
    const turnRemaining = roomState.status === "playing" && hasStarted && turnDeadlineTime
        ? Math.max(0, Math.ceil((turnDeadlineTime - clockNow) / 1000))
        : 0;
    const winnerMark = roomState.winnerId
        ? roomState.winnerId === hostId ? "X" : "O"
        : null;
    const roomClosed = ["cancelled", "declined", "expired"].includes(roomState.status);
    const isMyTurn = roomState.status === "playing" &&
        hasStarted &&
        roomState.turn === playerMark;
    const statusText = roomState.isDraw
        ? t("games.draw")
        : winnerMark
            ? t("games.winner", { mark: winnerMark })
            : roomState.status === "finished"
                ? t("games.gameFinished")
                : roomClosed
                    ? t("games.roomCancelled")
                : roomState.status === "waiting"
                    ? bothConnected
                        ? t("games.readyToStart")
                        : t("games.waitingForPlayer")
                    : roomState.status === "invited"
                        ? t("games.inviteWaiting")
                        : countdown > 0
                            ? t("games.countdownLabel", { seconds: countdown })
                            : isMyTurn
                                ? t("games.yourTurn")
                                : t("games.opponentTurn");
    const filteredFriends = useMemo(
        () => friends.filter((friend) =>
            friend.displayName?.toLowerCase().includes(friendSearch.trim().toLowerCase())
        ),
        [friends, friendSearch]
    );

    const playAt = (index) => {
        if (
            !socket?.connected ||
            !roomJoined ||
            !isMyTurn ||
            roomState.board[index] ||
            movePending
        ) return;

        const optimisticBoard = [...roomState.board];
        optimisticBoard[index] = playerMark;
        const previousState = roomState;
        setRoomState((current) => ({
            ...current,
            board: optimisticBoard,
            turn: playerMark === "X" ? "O" : "X",
            turnDeadlineAt: new Date(Date.now() + 15_000).toISOString(),
        }));
        setMovePending(true);
        socket.emit("caro:move", { roomId: room._id, index }, (result) => {
            if (!result?.ok) {
                setMovePending(false);
                setRoomState((current) => {
                    if (current.board[index] !== playerMark) return current;
                    return {
                        ...previousState,
                        board: previousState.board,
                        turn: previousState.turn,
                        turnDeadlineAt: previousState.turnDeadlineAt,
                    };
                });
                toast.error(result?.message || t("games.moveFailed"));
                return;
            }
            setMovePending(false);
        });
    };

    const startGame = () => {
        if (!socket?.connected || !roomJoined || startPending || !isHost || !bothConnected) return;
        setStartPending(true);
        socket.emit("caro:start", { roomId: room._id }, (result) => {
            if (!result?.ok) {
                setStartPending(false);
                toast.error(result?.message || t("games.startFailed"));
            }
        });
    };

    const inviteFriend = async (friend) => {
        if (sendingFriendId || !isHost) return;
        setSendingFriendId(friend._id);
        try {
            const result = await gameService.inviteFriendToCaroRoom(room._id, friend._id);
            setRoomState((previous) => ({ ...previous, ...result.room }));
            setFriendDialogOpen(false);
            setFriendSearch("");
            toast.success(t("games.inviteSentToast", { name: friend.displayName }));
        } catch (error) {
            console.error("Không thể mời bạn vào phòng caro:", error);
            toast.error(error.response?.data?.message || t("games.inviteSendFailed"));
        } finally {
            setSendingFriendId(null);
        }
    };

    const copyRoomCode = async () => {
        try {
            await navigator.clipboard.writeText(roomState.roomCode || "");
            toast.success(t("games.roomCodeCopied"));
        } catch (error) {
            console.error("Không thể sao chép mã phòng caro:", error);
            toast.error(t("games.roomCodeCopyFailed"));
        }
    };

    const leaveRoom = async () => {
        if (leaving) return;
        setLeaving(true);
        try {
            await gameService.leaveCaroRoom(room._id);
            if (socket?.connected) socket.emit("caro:leave", { roomId: room._id });
            onExit();
        } catch (error) {
            console.error("Không thể rời phòng caro:", error);
            toast.error(error.response?.data?.message || t("games.leaveRoomFailed"));
        } finally {
            setLeaving(false);
        }
    };

    const requestLeaveRoom = () => {
        if (roomState.status === "playing" || roomState.status === "finished") {
            setLeaveConfirmOpen(true);
        } else {
            leaveRoom();
        }
    };

    const respondToRematch = (response) => {
        if (!socket?.connected || rematchPending) return;
        setRematchPending(true);
        socket.emit("caro:rematch", { roomId: room._id, response }, (result) => {
            setRematchPending(false);
            if (!result?.ok) {
                toast.error(result?.message || t("games.startFailed"));
            }
        });
    };

    const waiting = ["waiting", "invited"].includes(roomState.status) || roomClosed;
    const canInvite = isHost &&
        (roomState.status === "waiting" || invitationExpired) &&
        !hasBothPlayers;

    return (
        <section className="relative flex min-h-full flex-col overflow-hidden bg-[radial-gradient(ellipse_at_50%_42%,#44954b_0%,#1d6339_42%,#123b2d_78%,#0b2924_100%)] px-3 pb-6 text-white sm:px-6">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="absolute -left-10 top-16 h-[70%] w-20 rounded-[45%] bg-gradient-to-r from-[#5d3218] via-[#965526] to-[#3a261c] opacity-70 blur-sm sm:w-28" />
                <div className="absolute -right-10 top-12 h-[72%] w-24 rounded-[45%] bg-gradient-to-r from-[#58401b] via-[#9b7131] to-[#31401f] opacity-65 blur-sm sm:w-32" />
                <div className="absolute -bottom-28 left-[-10%] h-64 w-[120%] rounded-[50%] bg-[radial-gradient(ellipse_at_50%_0%,#9fb54e_0%,#417d36_55%,#143c2d_100%)]" />
                <div className="absolute left-[8%] top-24 size-24 rounded-full bg-lime-300/10 blur-2xl" />
                <div className="absolute right-[10%] top-40 size-32 rounded-full bg-emerald-200/10 blur-2xl" />
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,0.25),transparent_35%,transparent_78%,rgba(0,0,0,0.2))]" />
            </div>

            <header className="relative z-10 mx-auto flex w-full max-w-3xl items-center justify-between py-3 sm:py-5">
                <button
                    type="button"
                    onClick={requestLeaveRoom}
                    disabled={leaving}
                    aria-label={t("games.backToGames")}
                    className="flex size-11 items-center justify-center rounded-xl border border-amber-200/30 bg-[#492909]/90 text-amber-100 shadow-lg transition hover:brightness-125 disabled:opacity-60"
                >
                    {leaving ? <LoaderCircle className="size-5 animate-spin" /> : <ArrowLeft className="size-5" />}
                </button>
                <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/25 px-3 py-2 text-xs font-semibold backdrop-blur sm:text-sm">
                    {connected
                        ? <span className="size-2 rounded-full bg-lime-400" />
                        : <LoaderCircle className="size-4 animate-spin" />}
                    {connected ? t("games.connected") : t("games.connectingRoom")}
                </div>
                <div className="flex size-11 items-center justify-center rounded-xl border border-amber-200/30 bg-[#492909]/90 text-amber-100 shadow-lg">
                    <Gamepad2 className="size-5" />
                </div>
            </header>

            <main className="relative z-10 mx-auto flex w-full max-w-[560px] flex-1 flex-col items-center justify-center gap-3 py-2 sm:gap-4">
                <div className="flex w-full items-center justify-between">
                    <CaroPlayer
                        participant={host}
                        mark="X"
                        isConnected={readyPlayers.host}
                        isActive={roomState.status === "playing" && roomState.turn === "X"}
                        fallbackName={t("games.host")}
                    />
                    <span className="ml-2 rounded-full bg-black/25 px-3 py-1 text-xs font-black text-amber-100">
                        VS
                    </span>
                </div>

                <div className="relative w-full overflow-hidden border-[3px] border-white bg-[#f9fdff] p-0.5 shadow-[0_14px_40px_rgba(0,0,0,0.38)]">
                    <div
                        role="grid"
                        aria-label={t("games.caro")}
                        className="grid aspect-square"
                        style={{
                            gridTemplateColumns: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`,
                            gridTemplateRows: `repeat(${BOARD_SIZE}, minmax(0, 1fr))`,
                        }}
                    >
                        {(roomState.board || Array(225).fill(null)).map((mark, index) => (
                            <button
                                key={index}
                                type="button"
                                role="gridcell"
                                disabled={!isMyTurn || Boolean(mark) || movePending || !connected || !roomJoined}
                                aria-label={t("games.boardLabel", {
                                    row: Math.floor(index / BOARD_SIZE) + 1,
                                    column: (index % BOARD_SIZE) + 1,
                                })}
                                onClick={() => playAt(index)}
                                className={`flex min-h-0 min-w-0 items-center justify-center border-b border-r border-sky-500/65 transition-colors ${
                                    isMyTurn && !mark && connected && roomJoined
                                        ? "cursor-pointer hover:bg-sky-100"
                                        : "cursor-default"
                                }`}
                            >
                                {mark === "X" && <X className="size-[72%] text-lime-600 drop-shadow-sm" strokeWidth={3.5} />}
                                {mark === "O" && <Circle className="size-[62%] text-red-600 drop-shadow-sm" strokeWidth={3.5} />}
                            </button>
                        ))}
                    </div>

                    {countdown > 0 && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
                            <div
                                role="status"
                                aria-live="assertive"
                                className="flex size-28 items-center justify-center rounded-full border-4 border-amber-100 bg-lime-500 text-6xl font-black text-green-950 shadow-[0_0_0_10px_rgba(0,0,0,0.18)] sm:size-36 sm:text-7xl"
                            >
                                {countdown}
                            </div>
                        </div>
                    )}
                </div>

                <div className="flex w-full items-center justify-between">
                    <div className="flex flex-col items-start gap-1">
                        <div className="rounded-full bg-black/25 px-3 py-1 text-sm font-extrabold text-amber-100">
                            {winnerMark ? <Trophy className="inline size-4 text-amber-300" /> : statusText}
                        </div>
                        {roomState.status === "playing" && hasStarted && (
                            <div
                                role="timer"
                                className={`rounded-full px-3 py-1 text-sm font-black ${
                                    turnRemaining <= 5
                                        ? "animate-pulse bg-red-500 text-white"
                                        : "bg-amber-300 text-amber-950"
                                }`}
                            >
                                {turnRemaining}s
                            </div>
                        )}
                    </div>
                    <CaroPlayer
                        participant={invitee}
                        mark="O"
                        isConnected={readyPlayers.invitee}
                        isActive={roomState.status === "playing" && roomState.turn === "O"}
                        fallbackName={t("games.opponent")}
                    />
                </div>
            </main>

            {waiting && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#061b12]/60 p-4 backdrop-blur-[2px]">
                    {roomState.matchType === "random" ? (
                        <section
                            role="dialog"
                            aria-modal="true"
                            className="w-full max-w-sm rounded-[2rem] border-4 border-lime-700 bg-lime-100 p-6 text-center text-green-950 shadow-2xl"
                        >
                            <LoaderCircle className="mx-auto size-12 animate-spin text-lime-700" />
                            <h2 className="mt-4 text-xl font-black">
                                {roomState.leftPlayerName
                                    ? t("games.randomOpponentLeft", { name: roomState.leftPlayerName })
                                    : t("games.waitingReplacement")}
                            </h2>
                            <p className="mt-2 text-sm text-green-900/75">
                                {t("games.waitingReplacement")}
                            </p>
                            <button
                                type="button"
                                onClick={requestLeaveRoom}
                                disabled={leaving}
                                className="mt-5 w-full rounded-xl border-b-4 border-stone-500 bg-stone-200 px-4 py-3 font-bold text-stone-800 active:translate-y-0.5 disabled:opacity-60"
                            >
                                {t("games.leaveRoom")}
                            </button>
                        </section>
                    ) : (
                    <section
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="caro-waiting-title"
                        className="relative w-full max-w-md rounded-[2rem] border-[8px] border-lime-800 bg-lime-100 px-5 pb-5 pt-4 text-center text-amber-950 shadow-[0_18px_50px_rgba(0,0,0,0.45)] sm:px-8"
                    >
                        <div className="absolute -top-5 left-1/2 -translate-x-1/2 rounded-t-2xl border-x-4 border-t-4 border-lime-800 bg-lime-300 px-6 py-2 font-black text-green-950 shadow-md">
                            {t("games.roomCode")}
                        </div>
                        <h1 id="caro-waiting-title" className="mt-5 text-xl font-black text-green-950 sm:text-2xl">
                            {t("games.friendRoom")}
                        </h1>
                        <div className="mt-4 flex items-center gap-2 rounded-xl border-4 border-stone-500 bg-[#332821] p-2 shadow-inner">
                            <span className="min-w-0 flex-1 truncate font-mono text-3xl font-black tracking-[0.2em] text-amber-100 sm:text-4xl">
                                {roomState.roomCode || "------"}
                            </span>
                            <button
                                type="button"
                                onClick={copyRoomCode}
                                aria-label={t("games.copyRoomCode")}
                                className="flex size-11 shrink-0 items-center justify-center rounded-lg border-b-4 border-amber-700 bg-amber-300 text-amber-950 transition hover:bg-amber-200 active:translate-y-0.5 active:border-b-2"
                            >
                                <Copy className="size-5" />
                            </button>
                        </div>
                        <p className="mt-2 text-xs font-medium text-green-900/75">{t("games.roomCodeHint")}</p>

                        <div className="mt-4 flex flex-wrap justify-center gap-2">
                            {canInvite && (
                                <button
                                    type="button"
                                    onClick={() => setFriendDialogOpen(true)}
                                    className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border-b-4 border-amber-800 bg-gradient-to-b from-amber-300 to-amber-500 px-5 font-extrabold text-amber-950 transition hover:brightness-105 active:translate-y-0.5 active:border-b-2"
                                >
                                    <UsersRound className="size-5" />
                                    {t("games.inviteFriend")}
                                </button>
                            )}
                            {isHost && roomState.status === "waiting" && bothConnected && (
                                <button
                                    type="button"
                                    onClick={startGame}
                                    disabled={startPending || !roomJoined}
                                    className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border-b-4 border-lime-800 bg-gradient-to-b from-lime-300 to-lime-500 px-6 text-lg font-black text-green-950 transition hover:brightness-105 active:translate-y-0.5 active:border-b-2 disabled:opacity-70"
                                >
                                    {startPending && <LoaderCircle className="size-5 animate-spin" />}
                                    {t("games.startGame")}
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={requestLeaveRoom}
                                disabled={leaving}
                                className="flex min-h-12 items-center justify-center gap-2 rounded-2xl border-b-4 border-stone-500 bg-stone-200 px-5 font-bold text-stone-800 transition hover:bg-white active:translate-y-0.5 active:border-b-2 disabled:opacity-60"
                            >
                                <DoorOpen className="size-5" />
                                {t("games.leaveRoom")}
                            </button>
                        </div>

                        <p role="status" className="mt-4 flex min-h-6 items-center justify-center gap-2 font-bold text-amber-900">
                            {roomClosed
                                ? t("games.roomCancelled")
                                : roomState.status === "invited" && !invitationExpired
                                ? <><LoaderCircle className="size-4 animate-spin" />{t("games.inviteWaiting")}</>
                                : invitationExpired
                                    ? t("games.inviteExpired")
                                : bothConnected
                                    ? isHost
                                        ? t("games.readyToStart")
                                        : <><LoaderCircle className="size-4 animate-spin" />{t("games.waitingForHost")}</>
                                    : <><LoaderCircle className="size-4 animate-spin" />{t("games.waitingForPlayer")}</>}
                        </p>
                    </section>
                    )}
                </div>
            )}

            {roomState.status === "finished" && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#061b12]/70 p-4 backdrop-blur-sm">
                    <section
                        role="dialog"
                        aria-modal="true"
                        className="w-full max-w-sm rounded-2xl border border-amber-200/30 bg-[#183d2c] p-6 text-center text-white shadow-2xl"
                    >
                        <Trophy className="mx-auto size-10 text-amber-300" />
                        <h2 className="mt-3 text-2xl font-black">{statusText}</h2>
                        <p className="mt-2 text-sm text-white/70">
                            {(isHost ? roomState.rematchHostRequested : roomState.rematchInviteeRequested)
                                ? t("games.waitingRematch")
                                : t("games.gameFinished")}
                        </p>
                        <div className="mt-5 grid grid-cols-2 gap-3">
                            <button
                                type="button"
                                disabled={rematchPending ||
                                    (isHost ? roomState.rematchHostRequested : roomState.rematchInviteeRequested)}
                                onClick={() => respondToRematch("accept")}
                                className="rounded-xl border-b-4 border-lime-800 bg-lime-400 px-4 py-3 font-black text-green-950 active:translate-y-0.5 disabled:opacity-60"
                            >
                                {rematchPending ? <LoaderCircle className="mx-auto size-5 animate-spin" /> : t("games.playAgain")}
                            </button>
                            <button
                                type="button"
                                disabled={rematchPending}
                                onClick={() => respondToRematch("decline")}
                                className="rounded-xl border-b-4 border-stone-600 bg-stone-200 px-4 py-3 font-bold text-stone-800 active:translate-y-0.5 disabled:opacity-60"
                            >
                                {t("games.leaveRoom")}
                            </button>
                        </div>
                    </section>
                </div>
            )}

            {leaveConfirmOpen && (
                <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
                    <section
                        role="dialog"
                        aria-modal="true"
                        className="w-full max-w-sm rounded-2xl border border-white/10 bg-background p-5 text-foreground shadow-2xl"
                    >
                        <h2 className="text-lg font-bold">{t("games.leaveRoom")}</h2>
                        <p className="mt-2 text-sm text-muted-foreground">{t("games.confirmLeaveGame")}</p>
                        <div className="mt-5 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setLeaveConfirmOpen(false)}
                                className="rounded-xl border px-4 py-2 font-semibold hover:bg-muted"
                            >
                                {t("common.cancel")}
                            </button>
                            <button
                                type="button"
                                disabled={leaving}
                                onClick={leaveRoom}
                                className="rounded-xl bg-red-600 px-4 py-2 font-bold text-white hover:bg-red-500 disabled:opacity-60"
                            >
                                {leaving ? <LoaderCircle className="size-5 animate-spin" /> : t("games.leaveRoom")}
                            </button>
                        </div>
                    </section>
                </div>
            )}

            {friendDialogOpen && (
                <div
                    className="absolute inset-0 z-40 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
                    onMouseDown={(event) => {
                        if (event.target === event.currentTarget) setFriendDialogOpen(false);
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="caro-friend-title"
                        className="w-full max-w-sm rounded-2xl border border-white/10 bg-background p-5 text-foreground shadow-2xl"
                    >
                        <div className="flex items-center gap-3">
                            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary">
                                <UsersRound className="size-5" />
                            </div>
                            <div>
                                <h2 id="caro-friend-title" className="font-semibold">{t("games.inviteFriend")}</h2>
                                <p className="mt-1 text-xs text-muted-foreground">{t("games.chooseFriend")}</p>
                            </div>
                        </div>
                        <label className="mt-4 flex h-10 items-center gap-2 rounded-xl border bg-muted/40 px-3">
                            <Search className="size-4 text-muted-foreground" />
                            <input
                                value={friendSearch}
                                onChange={(event) => setFriendSearch(event.target.value)}
                                placeholder={t("games.searchFriends")}
                                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                            />
                        </label>
                        <div className="mt-3 max-h-64 overflow-y-auto">
                            {friendsLoading && !friendsLoaded ? (
                                <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                                    <LoaderCircle className="size-4 animate-spin" />
                                    {t("common.loading")}
                                </div>
                            ) : !friendsLoaded ? (
                                <div className="py-6 text-center">
                                    <p className="text-sm text-muted-foreground">{t("games.friendsLoadFailed")}</p>
                                    <button
                                        type="button"
                                        onClick={fetchFriends}
                                        className="mt-2 text-sm font-semibold text-primary hover:underline"
                                    >
                                        {t("common.retry")}
                                    </button>
                                </div>
                            ) : filteredFriends.length ? (
                                <div className="space-y-1">
                                    {filteredFriends.map((friend) => (
                                        <button
                                            key={friend._id}
                                            type="button"
                                            disabled={Boolean(sendingFriendId)}
                                            onClick={() => inviteFriend(friend)}
                                            className="flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition hover:bg-muted disabled:opacity-60"
                                        >
                                            <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 font-semibold text-primary">
                                                {friend.avatarUrl
                                                    ? <img src={resolveAvatarUrl(friend.avatarUrl)} alt="" className="size-full object-cover" />
                                                    : friend.displayName?.trim()?.[0]?.toUpperCase() || "?"}
                                            </div>
                                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{friend.displayName}</span>
                                            {sendingFriendId === friend._id
                                                ? <LoaderCircle className="size-4 animate-spin text-primary" />
                                                : <Check className="size-4 text-muted-foreground" />}
                                        </button>
                                    ))}
                                </div>
                            ) : (
                                <p className="py-8 text-center text-sm text-muted-foreground">
                                    {friends.length ? t("games.noFriendMatch") : t("games.noFriends")}
                                </p>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => setFriendDialogOpen(false)}
                            className="mt-4 w-full rounded-xl border px-3 py-2 text-sm font-semibold transition hover:bg-muted"
                        >
                            {t("common.cancel")}
                        </button>
                    </div>
                </div>
            )}
        </section>
    );
};

export default CaroRoomGame;
