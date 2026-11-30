# Changelog

Language: [English](CHANGELOG.md) · [简体中文](CHANGELOG.zh-CN.md) · [中文 README](README.zh-CN.md)

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Human-facing localization for English and Simplified Chinese (`zh-CN`) in the `bb` CLI, selectable
  with `--locale`, `BB_LOCALE` or the system `LC_ALL` / `LANG` setting. Machine-facing data (JSON
  keys, enum values, command and flag names, schemas, exit codes and case YAML) stays English.
- English-first open-source documentation: reciprocal language links in `README.md` and
  `docs/{architecture,ci,security}.md`, full Simplified Chinese counterparts in `README.zh-CN.md`
  and `docs/zh-CN/`, plus bilingual contribution, security, support, conduct and changelog documents.
- Documentation tests that verify bilingual pairs and reciprocal language links.

### Changed

- Documentation now presents English as the primary language and points to Chinese counterparts
  instead of duplicating prose in a single file.

## [0.1.0] - P0–P6

### Added

- P0: plugin manifest, `bin/bb` entry point, independent test project scaffolding (`bb init`),
  JSON schemas, offline plugin validation and Node-based tests.
- P1: read-only SUT scanning with pluggable graph backends, code-graph inspection commands,
  evidence records and normalized `catalog/entries.yaml` with public contract snapshots.
- P2: entry review and contract application, scenario handoffs from the design agents, and
  reviewable portable case YAML generation (`bb cases gen` / `generate`).
- P3: case lifecycle and index commands, environment doctor/start/stop, case execution with
  redacted reports and triage handoffs.
- P4: portability gates (`bb cases lint --portable`, `bb cases validate`) and read-only
  compatibility verification (`bb verify`) against a rewritten service.
- P5: plugin-level `PreToolUse` / `PostToolUse` guardrails, session summaries and journaling, with
  signed run tokens for destructive operations and production runs.
- P6: bundled demo and golden repositories, end-to-end self-test, parallel runs and supporting
  skills/agents for discovery, design, execution and triage.
