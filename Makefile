# Soundscape developer tasks — `make check` gates every commit.
.PHONY: fmt lint typecheck test check dev

fmt:
	npm run format

typecheck:
	npm run typecheck

lint:
	npm run lint

test:
	npm test

check: fmt typecheck lint test

dev:
	npm run dev
