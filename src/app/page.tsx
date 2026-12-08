// Écran principal (M6) : point d'entrée par défaut du site. La partie
// quotidienne y est mise en avant (jouer tant qu'elle n'est pas commencée,
// score affiché une fois terminée) ; un second panneau mène à la
// configuration d'une partie à la demande (/a-la-demande).
import type { Metadata } from "next";
import HomeScreen from "@/components/home/HomeScreen";

export const metadata: Metadata = {
  title: "Accueil",
  description:
    "Itinaris — devinez la destination d'itinéraires en transports en commun. Partie quotidienne et parties à la demande.",
};

export default function HomePage() {
  return <HomeScreen />;
}
