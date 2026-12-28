// Mappa in memoria le cui voci scadono: la usano le sessioni e la cache delle risposte.
export class MappaConScadenza {
  #voci = new Map();
  #durataMs;

  constructor(durataMs) {
    this.#durataMs = durataMs;
  }

  #scaduta(voce) {
    return Date.now() - voce.da >= this.#durataMs;
  }

  /** Una voce scaduta non viene mai restituita, anche se la pulizia periodica non è ancora passata. */
  get(chiave) {
    const voce = this.#voci.get(chiave);
    return voce && !this.#scaduta(voce) ? voce.valore : undefined;
  }

  /** Salva la voce e fa ripartire la sua scadenza. */
  set(chiave, valore) {
    this.#voci.set(chiave, { valore, da: Date.now() });
  }

  delete(chiave) {
    this.#voci.delete(chiave);
  }

  /** Elimina tutte le voci e dice quante erano, comprese le scadute non ancora rimosse. */
  svuota() {
    const rimosse = this.#voci.size;
    this.#voci.clear();
    return rimosse;
  }

  /** Libera la memoria occupata dalle voci scadute e dice quante erano. */
  pulisci() {
    let rimosse = 0;
    for (const [chiave, voce] of this.#voci) {
      if (this.#scaduta(voce)) {
        this.#voci.delete(chiave);
        rimosse++;
      }
    }
    return rimosse;
  }
}
