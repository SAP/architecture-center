[![REUSE status](https://api.reuse.software/badge/github.com/SAP/architecture-center)](https://api.reuse.software/info/github.com/SAP/architecture-center) [![Deploy main site to Cloudflare](https://github.com/SAP/architecture-center/actions/workflows/deploy-to-cloudflare.yml/badge.svg)](https://github.com/SAP/architecture-center/actions/workflows/deploy-to-cloudflare.yml) [![Periodic Link Checker](https://github.com/SAP/architecture-center/actions/workflows/link-watcher.yml/badge.svg)](https://github.com/SAP/architecture-center/actions/workflows/link-watcher.yml) [![CodeQL](https://github.com/SAP/architecture-center/actions/workflows/github-code-scanning/codeql/badge.svg)](https://github.com/SAP/architecture-center/actions/workflows/github-code-scanning/codeql) [![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/SAP/architecture-center/badge)](https://scorecard.dev/viewer/?uri=github.com/SAP/architecture-center) [![Security Audit](https://github.com/SAP/architecture-center/actions/workflows/security-audit.yml/badge.svg)](https://github.com/SAP/architecture-center/actions/workflows/security-audit.yml) [![Scorecard supply-chain security](https://github.com/SAP/architecture-center/actions/workflows/scorecard.yml/badge.svg)](https://github.com/SAP/architecture-center/actions/workflows/scorecard.yml)

![SAP Architecture Center](static/img/sap-architecture-center-logo-v21-450x345.webp)

# [SAP Architecture Center](https://architecture.learning.sap.com)

Reference architectures are templates in their simplest form. They generalize specific implementations of software with a common set of components, vocabulary, or configuration. In the SAP context, this means showing how applications, data, and AI operate at the product and service level, and how you can take advantage of repeatable best practices to optimize your SAP cloud and on-premises investments.

A reference architecture outlines the interactions between various services, showcasing how they work together seamlessly. It also demonstrates how these services integrate with business applications from SAP, partners, and third-party providers. This holistic view helps organizations understand the components needed to build a cohesive and efficient system. These templates provide a standardized approach to designing systems, ensuring best practices and optimal configurations are followed. They can easily be customized or adapted to a customer's unique environment and provide a foundation for adopting the latest cloud innovations from SAP.

## Requirements and Setup

### Prerequisites

- **Node.js** >= 22.0
- **npm** or **pnpm**
- **Git**

### Local Development Setup

#### 1. Clone the Repository

```bash
git clone https://github.com/SAP/architecture-center.git
cd architecture-center
```

#### 2. Install Dependencies

```bash
npm install
```

#### 3. Start Development Server

```bash
npm start
```

This will start the Docusaurus development server. Open http://localhost:3000 in your browser to view the site.

The development server supports hot reloading - changes to source files will automatically refresh the browser.

##### Local Matomo analytics (optional)

The public tracker configuration is defined in `src/clientModules/matomo.ts`:
Matomo URL `http://localhost:8000/`, website ID `1`. Adjust `matomoConfig` for your
local installation, or set it to `null` to disable tracking. No `.env` values are needed.
Restart the development server after changing configuration.

Tracking is restricted to site hosts `localhost`, `127.0.0.1`, and `[::1]`. It remains
disabled on deployed hosts; the endpoint and host restriction need review before deployment.

This first increment records the initial page and subsequent Docusaurus navigation,
using the current page title and URL. Only the final branding suffix
(` | SAP Architecture Center`) is removed from the analytics title, using the configured
site title and delimiter; the browser-tab title is unchanged. Heading fragments and search-highlighting
(`_highlight`) changes do not produce extra views; campaign parameters are retained.
The search route is deliberately untracked for now because its query changes while typing.
Diagram events, automatic link tracking, custom dimensions, and heartbeat are not enabled yet.

In browser DevTools, filter Network requests for `matomo.php`: expect one page-view
request per content-page navigation. Check the local Matomo real-time visitor log as well.
Do not add the standard Matomo snippet alongside this integration: it would duplicate views.

#### 4. Build for Production

```bash
npm run build
```

This generates static content in the `build` directory that can be served by any static hosting service.

#### 5. Run Linting

```bash
npm run lint          # Check for linting errors
npm run lint:fix      # Auto-fix linting errors
```

#### 6. Security Audit

```bash
npm run security:audit        # Check production dependencies for vulnerabilities
npm run security:audit-fix    # Automatically fix vulnerabilities where possible
npm run security:check        # Run audit and check for outdated packages
npm run security:update       # Update packages and fix vulnerabilities
```

**Note**: The security audit checks only production dependencies (excludes devDependencies) to focus on what gets deployed.

For detailed contribution guidelines, refer to the [Community of Practice | Intro](docs/community/intro.md).

## Support, Feedback, Contributing

This project is open to feature requests/suggestions, bug reports etc. via [GitHub issues](https://github.com/SAP/architecture-center/issues). Contribution and feedback are encouraged and always welcome. For more information about how to contribute, the project structure, as well as additional contribution information, see our [Contribution Guidelines](CONTRIBUTING.md).

## Security / Disclosure
If you find any bug that may be a security problem, please follow the instructions in our [security policy](https://github.com/SAP/architecture-center/security/policy) on how to report it. Please do not create GitHub issues for security-related doubts or problems.

## Code of Conduct

We as members, contributors, and leaders pledge to make participation in our community a harassment-free experience for everyone. By participating in this project, you agree to abide by its [Code of Conduct](https://github.com/SAP/.github/blob/main/CODE_OF_CONDUCT.md) at all times.

## Licensing

Copyright 2026 SAP SE or an SAP affiliate company and architecture-center contributors. Please see our [LICENSE](LICENSE) for copyright and license information. Detailed information including third-party components and their licensing/copyright information is available [via the REUSE tool](https://api.reuse.software/info/github.com/SAP/architecture-center).
