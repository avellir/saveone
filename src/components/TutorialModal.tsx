"use client";

import { useEffect, useState } from "react";
import type { Copy } from "@/lib/i18n";

interface TutorialModalProps {
  copy: Copy;
  onContinue: () => void;
}

export function TutorialModal({ copy, onContinue }: TutorialModalProps) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 1200);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="tutorial-heading">
      <div className="tutorial-card">
        <h2 id="tutorial-heading" className="display-title display-title--section">
          {copy.didYouKnow}
        </h2>
        <p className="tutorial-text">{copy.tutorialText}</p>
        <button
          id="btn-tutorial-continue"
          type="button"
          className="menu-btn menu-btn--primary"
          disabled={!ready}
          onClick={onContinue}
        >
          {copy.continueBtn}
        </button>
      </div>
    </div>
  );
}
