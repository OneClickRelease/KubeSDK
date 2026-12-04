# Contributing to KubeSDK

Thank you for your interest in contributing to KubeSDK!

## License & Contribution Terms

KubeSDK is licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)**. See [LICENSE](./LICENSE) for the full license text.

By submitting a contribution (pull request, patch, issue snippet, or other submission) to this repository, you agree that:

1. Your contribution is licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** for inclusion in this project.
2. You have the legal right and authority to submit the contribution under these terms.
3. All commits should include a `Signed-off-by` line (Developer Certificate of Origin) when possible:
   ```sh
   git commit -s -m "feat: describe your change"
   ```

## Development Workflow

1. Fork the repository and create a feature branch from `main`.
2. Install dependencies: `npm install`
3. Run the development server: `npm run dev`
4. Verify tests, linting, and production build before opening a PR:
   ```sh
   npm test
   npm run lint
   npm run build
   ```

## Code of Conduct

Please note that this project follows the [Code of Conduct](./CODE_OF_CONDUCT.md).
