"use client";

// Écran principal (M6) : choix des modes de jeu.
// - Partie quotidienne (mise en avant) : tant qu'elle n'a pas été jouée,
//   le panneau propose d'y accéder (/jouer) ; une fois terminée, il affiche
//   le score du jour (et les carrés des manches) avec un lien vers le détail.
//   Une partie commencée mais non terminée propose « Reprendre ».
// - Partie à la demande : mène à /a-la-demande (périmètre, difficulté,
//   nombre de tours) — le match correspondant sera généré ensuite (M6).
//
// L'état du jour vient de GET /api/home (lecture seule : ni session créée,
// ni itinéraires générés à ce stade).

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { HomeSummary } from "@/lib/game-types";

export default function HomeScreen() {
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/home");
        const json: unknown = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError((json as { error?: string }).error ?? "État du jour indisponible.");
          return;
        }
        setSummary(json as HomeSummary);
      } catch {
        if (!cancelled) setError("Connexion impossible. Rechargez la page.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const finishedRoutes = summary?.routes.filter((r) => r.status !== "PENDING").length ?? 0;

  return (
    <div className="dm-wrap">
      <header className="dm-topbar">
        <span className="dm-logo">
          <Image
            src="/logo.jpeg"
            alt=""
            width={40}
            height={24}
            className="dm-logo-img"
            priority
          />
          <span className="dm-logo-text">
            Itin<span>aris</span>
          </span>
        </span>
        <span className="dm-home-date">
          {summary ? `Défi du ${summary.date}` : "Chargement…"}
        </span>
      </header>

      <main className="dm-home">
        <p className="dm-eyebrow">Devinez la destination</p>
        <h1 className="dm-title">
          Une ville de départ, une durée de trajet : devinez l&apos;itinéraire <span>mystère</span>
        </h1>
        <p className="dm-lede">
          Sauras-tu retrouver la destination secrète ?
        </p>

        {error ? (
          <div className="dm-card">
            <p className="dm-hint-body">{error}</p>
          </div>
        ) : null}

        <div className="dm-modes">
          {/* ---------- Partie à la demande ---------- */}
          <section className="dm-mode-card" aria-labelledby="dm-ondemand-title">
            <p className="dm-mode-tag">Partie unique</p>
            {/* <h2 id="dm-ondemand-title">Partie à la demande</h2> */}
            <p className="dm-mode-desc">
              Configure ta partie et lance-toi !
            </p>
            <Link className="dm-btn dm-mode-cta" href="/a-la-demande">
              Lancer une partie →
            </Link>
          </section>

          {/* ---------- Partie quotidienne (mise en avant) ---------- */}
          <section className="dm-mode-card dm-mode-primary" aria-labelledby="dm-daily-title">
            <p className="dm-mode-tag">Jeu quotidien</p>
            <h2 id="dm-daily-title">
              {summary ? `Partie du ${summary.date}` : "Partie du jour"}
            </h2>
            {!summary ? (
              <p className="dm-mode-desc">Chargement de l&apos;état du jour…</p>
            ) : !summary.played ? (
              <>
                <p className="dm-mode-desc">
                  3 itinéraires en France & Europe, 6 essais par itinéraire, compare-toi à tes amis !
                </p>
                <Link className="dm-btn dm-btn-primary dm-mode-cta" href="/jouer">
                  ▶ Jouer la partie du jour
                </Link>
              </>
            ) : !summary.matchFinished ? (
              <>
                <p className="dm-mode-desc">
                  Partie du {summary.date} en cours — {finishedRoutes}/
                  {summary.routes.length} itinéraires terminés.
                </p>
                <Link className="dm-btn dm-btn-primary dm-mode-cta" href="/jouer">
                  ▶ Reprendre la partie
                </Link>
              </>
            ) : (
              <>
                <p className="dm-mode-desc">
                  Partie du {summary.date} terminée, voici ton score :
                </p>
                <p className="dm-mode-score">{summary.totalScore} pts</p>
                <p className="dm-mode-squares" aria-label="Résultat des itinéraires">
                  {summary.routes.map((r) => (
                    <span key={r.index} title={`Itinéraire ${r.index} — ${r.score} pts`}>
                      {r.squares || "—"}{" "}
                    </span>
                  ))}
                </p>
                <Link className="dm-btn dm-mode-cta" href="/jouer">
                  Voir le détail du résultat →
                </Link>
              </>
            )}
          </section>

          {/* ---------- Tutoriel ---------- */}
          <section className="dm-mode-card" aria-labelledby="dm-tuto-title">
            <p className="dm-mode-tag">Tutoriel</p>
            <h2 id="dm-tuto-title">Comment jouer ?</h2>
            <p className="dm-mode-desc">
              Découvre les règles en jouant une partie d&apos;essai !
            </p>
            <Link className="dm-btn dm-mode-cta" href="/jouer?tutoriel=1">
              📖 Lancer le tutoriel
            </Link>
          </section>
        </div>

        <footer className="dm-foot">
          Nouveau jeu quotidien à minuit (GMT + 1), découvre les règles dans le{" "}
          <Link href="/jouer?tutoriel=1">tutoriel</Link>.
        </footer>
      </main>
    </div>
  );
}
