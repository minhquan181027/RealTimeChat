export const CHAT_THEMES = [
    {
        id: "default",
        name: "Mặc định",
        category: "default",
        background: null,
        preview: "var(--color-base-100)",
        colors: {
            sender: "color-mix(in srgb, var(--color-primary) 20%, transparent)",
            receiver: "var(--color-background)",
            text: "var(--color-foreground)",
            audioSender: "var(--color-primary)",
            audioReceiver: "var(--color-muted)",
        },
    },
    {
        id: "galaxy",
        name: "Galaxy",
        category: "space",
        background: "/themes/galaxy.avif",
        colors: {
            sender: "#F28C28",
            receiver: "#39334F",
            text: "#FFFFFF",
        },
    },
    {
        id: "sunset",
        name: "Sunset",
        category: "nature",
        background: "/themes/sunset.jpg",
        colors: {
            sender: "#D85B45",
            receiver: "#6B3A57",
            text: "#FFFFFF",
        },
    },
    {
        id: "ocean",
        name: "Ocean",
        category: "nature",
        background: "/themes/ocean.avif",
        colors: {
            sender: "#087EA4",
            receiver: "#194A66",
            text: "#FFFFFF",
        },
    },
    {
        id: "mountain",
        name: "Mountain",
        category: "nature",
        background: "/themes/mountain.jpg",
        colors: {
            sender: "#4F7054",
            receiver: "#384641",
            text: "#FFFFFF",
        },
    },
    {
        id: "dreamy",
        name: "Dreamy",
        category: "dream",
        background: "/themes/dreamy.jpg",
        colors: {
            sender: "#8B5CF6",
            receiver: "#5B477A",
            text: "#FFFFFF",
        },
    },
];

export const getChatTheme = (themeId) =>
    CHAT_THEMES.find((theme) => theme.id === themeId) || CHAT_THEMES[0];
