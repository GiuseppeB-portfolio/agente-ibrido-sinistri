import os

# Il servizio si rifiuta di partire senza chiave: nei test ne basta una finta, l'API non viene chiamata.
os.environ["ANTHROPIC_API_KEY"] = "chiave-finta-per-i-test"
