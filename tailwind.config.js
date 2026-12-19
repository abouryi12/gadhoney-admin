/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        cream: {
          DEFAULT: "#FBF1D9",
          card: "#FFFDF7",
          soft: "#F6E9C8",
          border: "#E6D5AD",
        },
        brand: {
          green: "#1F4D2B",
          "green-dark": "#15361E",
          burgundy: "#6B1B2A",
          gold: "#E8A317",
          "gold-dark": "#B87A14",
          espresso: "#2B1E16",
        },
      },
      fontFamily: {
        sans: ['"Inter"', '"IBM Plex Sans Arabic"', "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
