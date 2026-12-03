# A sandbox image for building and testing software: the base image plus Go, a current Node.js, PostgreSQL and
# shellcheck. install.sh builds it after the base image; pick it as the image of an environment in the app.
# Another image of your own works the same way: start FROM sleutel-sandbox, keep user 1000, and give it the label
# sleutel.sandbox.image with a short name of its own.
ARG BASE=sleutel-sandbox
FROM ${BASE}
USER root
ARG GO_VERSION=1.26.11
ARG GO_SHA256_AMD64=9849f4e04ee35303714e34fbc3ac8ab44ea3e448a95aa182f91e3b9b79c710ec
ARG GO_SHA256_ARM64=6c2f29b458b5add0835f18b776f69c8881a6d88428f1484a6da55755e620757e
ARG NODE_VERSION=22.23.5
ARG NODE_SHA256_X64=cdeb8670a0c81f51b4dc4ac61919f9b1ad917b304bf8221eb939570663d240f8
ARG NODE_SHA256_ARM64=2babb9eb5264860d540849f4b064a6fbdebcdc323657d9d382ce23d313fd5e09
ARG PG_MAJOR=16
RUN set -eux; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
      amd64) go_sha=$GO_SHA256_AMD64; node_arch=x64; node_sha=$NODE_SHA256_X64 ;; \
      arm64) go_sha=$GO_SHA256_ARM64; node_arch=arm64; node_sha=$NODE_SHA256_ARM64 ;; \
      *) echo "no Go and Node.js downloads are listed here for $arch"; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends shellcheck postgresql-common; \
    # PostgreSQL comes from the project's own package archive, and without a database of the system: there is no
    # service in a sandbox. A sandbox makes its own database in its home folder (see the hint below).
    sed -i 's/^#\?create_main_cluster.*/create_main_cluster = false/' /etc/postgresql-common/createcluster.conf; \
    /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y; \
    apt-get install -y --no-install-recommends "postgresql-$PG_MAJOR"; \
    rm -rf /var/lib/apt/lists/*; \
    curl -fsSL -o /tmp/go.tgz "https://go.dev/dl/go${GO_VERSION}.linux-${arch}.tar.gz"; \
    echo "$go_sha  /tmp/go.tgz" | sha256sum -c -; \
    tar -C /usr/local -xzf /tmp/go.tgz; rm /tmp/go.tgz; \
    curl -fsSL -o /tmp/node.txz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${node_arch}.tar.xz"; \
    echo "$node_sha  /tmp/node.txz" | sha256sum -c -; \
    tar -C /usr/local -xJf /tmp/node.txz --strip-components=1 --no-same-owner --exclude=CHANGELOG.md --exclude=README.md --exclude=LICENSE; rm /tmp/node.txz; \
    /usr/local/bin/npm config set prefix /home/sandbox/.npm-global --location=global; \
    /usr/local/bin/corepack enable; \
    find / -xdev -type f -perm /6000 -exec chmod a-s {} +
ENV PATH=/home/sandbox/go/bin:/usr/local/go/bin:/usr/lib/postgresql/${PG_MAJOR}/bin:$PATH \
    NEXT_TELEMETRY_DISABLED=1
RUN printf 'umask 022\nexport PATH="%s"\n' "$PATH" > /etc/profile.d/00-sleutel.sh \
    && go version && node --version && npm --version && postgres --version && shellcheck --version | head -n 2
LABEL sleutel.sandbox.image="dev" \
      sleutel.sandbox.title="Development" \
      sleutel.sandbox.about="The base image plus Go 1.26, Node.js 22, PostgreSQL 16 and shellcheck, for building and testing software projects." \
      sleutel.sandbox.hint="Debian Linux for software development: Go 1.26, Node.js 22 with npm, Python 3.12 with pip, a C/C++ toolchain, git, shellcheck, and PostgreSQL 16. PostgreSQL has no system service: its programs (initdb, pg_ctl, psql, createdb) are on the PATH and a database runs from the home folder, for example: initdb -D ~/pg && pg_ctl -D ~/pg -o '-k /tmp' -l ~/pg.log -w start; then connect with psql -h localhost postgres."
USER 1000:1000
