import { useState } from "react";
import { ArrowLeft, LoaderCircle, UsersRound, X, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

const CaroLobby = ({
    onBack,
    onQuickPlay,
    onPlayWithFriend,
    creatingRoom,
    onJoinRoom,
    joiningRoom,
    matchingRandom,
    onCancelQuickMatch,
}) => {
    const { t } = useTranslation();
    const [roomCode, setRoomCode] = useState("");

    const submitRoomCode = (event) => {
        event.preventDefault();
        if (roomCode.length === 6 && !joiningRoom) onJoinRoom(roomCode);
    };

    return (
        <section className="relative flex min-h-full flex-col overflow-hidden bg-[radial-gradient(ellipse_at_50%_70%,#78b84b_0%,#317a39_38%,#12432e_76%,#0d2f28_100%)] text-white">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                <div className="absolute -left-20 top-24 size-64 rounded-full bg-lime-300/10 blur-3xl" />
                <div className="absolute -right-20 top-10 size-72 rounded-full bg-emerald-300/10 blur-3xl" />
                <div className="absolute inset-x-0 bottom-0 h-1/3 bg-[linear-gradient(0deg,rgba(12,48,31,0.55),transparent)]" />
                <div className="absolute bottom-[-18%] left-[-10%] h-1/3 w-[120%] rounded-[50%] bg-lime-200/10 blur-xl" />
            </div>

            <header className="relative z-10 flex items-center justify-between gap-3 p-4 sm:p-6">
                <button
                    type="button"
                    onClick={onBack}
                    aria-label={t("games.backToGames")}
                    className="flex size-11 items-center justify-center rounded-xl border border-white/15 bg-black/20 text-white shadow-lg transition hover:bg-black/35"
                >
                    <ArrowLeft className="size-5" />
                </button>
                <span className="rounded-full border border-white/15 bg-black/20 px-4 py-2 text-sm font-semibold backdrop-blur">
                    {t("games.twoPlayers")}
                </span>
            </header>

            <div className="relative z-10 mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center px-5 pb-10 pt-4 text-center">
                <div className="mb-3 flex items-center justify-center gap-1 drop-shadow-[0_8px_0_rgba(27,65,21,0.65)]">
                    <span className="text-6xl font-black tracking-tight text-amber-300 sm:text-8xl">C</span>
                    <X className="size-12 text-lime-200 sm:size-16" strokeWidth={4} />
                    <span className="text-6xl font-black tracking-tight text-amber-300 sm:text-8xl">O</span>
                </div>
                <h1 className="text-2xl font-extrabold tracking-[0.24em] text-white drop-shadow-lg sm:text-3xl">
                    {t("games.caro")}
                </h1>
                <p className="mt-3 max-w-md text-sm leading-6 text-white/75">
                    {t("games.caroDescription")}
                </p>

                <div className="mt-8 grid w-full max-w-md gap-3 sm:mt-10 sm:gap-4">
                    <button
                        type="button"
                        onClick={onQuickPlay}
                        disabled={matchingRandom}
                        className="group flex min-h-16 items-center justify-center gap-3 rounded-2xl border-2 border-lime-200/80 bg-gradient-to-b from-lime-300 to-lime-500 px-5 py-3 text-lg font-extrabold text-green-950 shadow-[0_6px_0_#346b24,0_12px_24px_rgba(0,0,0,0.24)] transition hover:brightness-105 active:translate-y-1 active:shadow-[0_2px_0_#346b24] disabled:cursor-wait disabled:opacity-70"
                    >
                        {matchingRandom
                            ? <LoaderCircle className="size-6 animate-spin" />
                            : <Zap className="size-6 transition-transform group-hover:scale-110" />}
                        {matchingRandom ? t("games.searchingOpponent") : t("games.quickMatch")}
                    </button>
                    <button
                        type="button"
                        onClick={onPlayWithFriend}
                        disabled={creatingRoom}
                        className="group flex min-h-16 items-center justify-center gap-3 rounded-2xl border-2 border-amber-100/80 bg-gradient-to-b from-amber-200 to-amber-400 px-5 py-3 text-lg font-extrabold text-amber-950 shadow-[0_6px_0_#8f5b1c,0_12px_24px_rgba(0,0,0,0.24)] transition hover:brightness-105 active:translate-y-1 active:shadow-[0_2px_0_#8f5b1c] disabled:cursor-wait disabled:opacity-70"
                    >
                        {creatingRoom
                            ? <LoaderCircle className="size-6 animate-spin" />
                            : <UsersRound className="size-6 transition-transform group-hover:scale-110" />}
                        {creatingRoom ? t("common.loading") : t("games.playWithFriend")}
                    </button>
                </div>

                <form
                    onSubmit={submitRoomCode}
                    className="mt-7 flex w-full max-w-md items-center gap-2 rounded-2xl border border-white/15 bg-black/20 p-2 backdrop-blur"
                >
                    <label className="sr-only" htmlFor="caro-room-code">{t("games.roomCode")}</label>
                    <input
                        id="caro-room-code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={roomCode}
                        onChange={(event) => setRoomCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder={t("games.enterRoomCode")}
                        className="h-11 min-w-0 flex-1 rounded-xl bg-black/20 px-3 text-center font-mono text-lg font-bold tracking-[0.3em] text-white outline-none placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-white/50 focus-visible:ring-2 focus-visible:ring-amber-300"
                    />
                    <button
                        type="submit"
                        disabled={roomCode.length !== 6 || joiningRoom}
                        className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 font-bold text-amber-950 transition hover:bg-amber-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {joiningRoom && <LoaderCircle className="size-4 animate-spin" />}
                        {joiningRoom ? t("common.loading") : t("games.joinRoom")}
                    </button>
                </form>

                <p className="mt-8 max-w-md text-xs leading-5 text-white/65">
                    {t("games.lobbyNotice")}
                </p>
            </div>

            {matchingRandom && (
                <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#061b12]/75 p-5 backdrop-blur-sm">
                    <section
                        role="dialog"
                        aria-modal="true"
                        className="w-full max-w-sm rounded-[2rem] border-4 border-lime-700 bg-lime-100 p-6 text-center text-green-950 shadow-2xl"
                    >
                        <LoaderCircle className="mx-auto size-12 animate-spin text-lime-700" />
                        <h2 className="mt-4 text-xl font-black">{t("games.searchingOpponent")}</h2>
                        <p className="mt-2 text-sm text-green-900/75">{t("games.waitingRandomOpponent")}</p>
                        <button
                            type="button"
                            onClick={onCancelQuickMatch}
                            className="mt-5 w-full rounded-xl border-b-4 border-stone-500 bg-stone-200 px-4 py-3 font-bold text-stone-800 active:translate-y-0.5"
                        >
                            {t("common.cancel")}
                        </button>
                    </section>
                </div>
            )}
        </section>
    );
};

export default CaroLobby;
