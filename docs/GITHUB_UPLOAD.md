# Uploading Yen GPT to GitHub

Your faculty will check the repository during the presentation, so it should show the code, the documents and a clear history.

## 1. Check whether you already have a repo

Open https://github.com/ while signed in and look under "Your repositories". If there is nothing for Yen GPT, create one.

## 2. Create the repository

1. github.com > New repository.
2. Name: `yen-gpt`. Description: "Yen GPT: AI-powered Socratic learning and college information assistant (MSc project)".
3. Choose **Private** if you want to control who sees it, then add your supervisor as a collaborator (Settings > Collaborators). Choose **Public** only if you are happy for anyone to read the code.
4. Do **not** tick "Add a README", ".gitignore" or a licence (the project already has them).

## 3. Push the project from your computer

Unzip the project, open a terminal in the folder, then:

```bash
git init
git branch -M main
git add .
git status          # check that .env and node_modules are NOT listed
git commit -m "Yen GPT: five-step tutor, college assistant, documentation"
git remote add origin https://github.com/<your-username>/yen-gpt.git
git push -u origin main
```

If git asks who you are, run `git config --global user.name "Hasan M. Fahmee"` and `git config --global user.email "<your email>"` first. When you push, GitHub asks you to sign in; use a personal access token (Settings > Developer settings > Personal access tokens) instead of your password, or sign in with the GitHub CLI (`gh auth login`).

## 4. Never upload secrets

`.env` is already ignored by `.gitignore`. Check `git status` before the first commit. If a key was ever committed, rotate it (create a new one) rather than only deleting the file.

## 5. What the repository shows

| Item | Where |
|---|---|
| Source code | `src/` |
| Database migrations | `drizzle/` (college tables in `0023_college_assistant.sql`) |
| Sample college corpus (fictional) | `data/college-sample/` |
| Tests | `tests/` (college tests in `tests/college/`) |
| Evaluation cases and harness | `evals/` |
| Synopsis (Word) and viva slides | `docs/project-documents/` |
| Setup, architecture, module traceability, evaluation, user guide | `docs/` |

## 6. Good habits before the presentation

- Make a few meaningful commits from now on (for example "Add evaluation results", "Fix typo in README") so the history shows continued work.
- Add the repository link to your last slide and to the synopsis cover if your coordinator asks for it.
- Tag the version you present: `git tag -a v0.1-phase1 -m "Phase I viva" && git push --tags`.
