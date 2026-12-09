CODE ?= code
PROFILE ?= Latex
VERSION ?= 0.1.0
AI_VARIANT ?= experimental

CORE_VSIX := packages/latex-comfort/latex-comfort-$(VERSION).vsix
STABLE_VSIX := packages/latex-comfort-ai/latex-comfort-ai-$(VERSION).vsix
EXPERIMENTAL_VSIX := packages/latex-comfort-ai-experimental/latex-comfort-ai-experimental-$(VERSION).vsix

.DEFAULT_GOAL := build

.PHONY: help build typecheck test check package package-core package-stable package-experimental \
	install install-core install-ai install-stable install-experimental

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-22s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

build: ## Compile all extensions and webview
	pnpm build

typecheck: ## Run TypeScript typecheck across workspace
	pnpm typecheck

test: ## Run notice checks and unit tests
	pnpm test

check: typecheck test ## Run typecheck and tests

package-core: ## Build and package latex-comfort core VSIX
	pnpm verify:notices
	pnpm build:core
	cd packages/latex-comfort && npx --yes @vscode/vsce@latest package --no-dependencies --allow-missing-repository -o latex-comfort-$(VERSION).vsix

package-stable: ## Build and package latex-comfort-ai (stable) VSIX
	pnpm package:stable

package-experimental: ## Build and package latex-comfort-ai-experimental VSIX
	pnpm package:experimental

package: package-core package-stable package-experimental ## Build and package all VSIX files

install-core: package-core ## Build, package, and install core extension into VS Code profile
	$(CODE) --profile "$(PROFILE)" --install-extension "$(CORE_VSIX)" --force

install-ai: package-$(AI_VARIANT) ## Build, package, and install AI extension (AI_VARIANT=experimental|stable)
	@vsix="$(if $(filter stable,$(AI_VARIANT)),$(STABLE_VSIX),$(EXPERIMENTAL_VSIX))"; \
	$(CODE) --profile "$(PROFILE)" --install-extension "$$vsix" --force

install: install-core install-ai ## Build, package, and install core + AI extension into VS Code profile

install-stable: ## Build, package, and install core + stable AI extension
	$(MAKE) install AI_VARIANT=stable

install-experimental: ## Build, package, and install core + experimental AI extension
	$(MAKE) install AI_VARIANT=experimental
