# The computer the chat model gets: Debian with Python, Node.js and common command-line tools.
# This is the "base" image of the sandbox runner; every other sandbox image is built on top of it (see dev/).
# Runs as user "sandbox" (1000) with a read-only system. /workspace and the home folder are RAM disks, or Docker
# volumes when an environment keeps its workspace on disk.
FROM python:3.12-slim
ENV DEBIAN_FRONTEND=noninteractive PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash coreutils findutils grep sed gawk procps less file tree jq bc \
      curl wget ca-certificates git openssh-client dnsutils iputils-ping netcat-openbsd socat rsync \
      zip unzip xz-utils bzip2 p7zip-full sqlite3 \
      nodejs npm \
      build-essential pkg-config \
      imagemagick ghostscript poppler-utils pandoc \
      fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && pip install numpy pandas matplotlib scipy scikit-learn requests httpx beautifulsoup4 lxml openpyxl xlsxwriter python-docx python-pptx pypdf pillow pyyaml tabulate rich sympy \
    && useradd -m -u 1000 -s /bin/bash sandbox \
    && mkdir -p /workspace && chown sandbox:sandbox /workspace \
    && npm config set prefix /home/sandbox/.npm-global --location=global \
    # /var/tmp is the short name of the folder for temporary files in the home folder (see TMPDIR in runner.js).
    && install -d -o sandbox -g sandbox /home/sandbox/.cache /home/sandbox/.cache/tmp && rm -rf /var/tmp && ln -s /home/sandbox/.cache/tmp /var/tmp \
    # Nothing in a sandbox may raise its rights: no file keeps a setuid or setgid bit.
    && find / -xdev -type f -perm /6000 -exec chmod a-s {} +
ENV PATH=/home/sandbox/.local/bin:/home/sandbox/.npm-global/bin:$PATH \
    NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
# Commands run in a login shell, and Debian's /etc/profile starts PATH from scratch: put the image's PATH back.
RUN printf 'umask 022\nexport PATH="%s"\n' "$PATH" > /etc/profile.d/00-sleutel.sh
# "job" runs long commands in the background; see "job help".
COPY job /usr/local/bin/job
RUN chmod 755 /usr/local/bin/job
# What the runner and the app show for this image. The hint is given to the model.
LABEL sleutel.sandbox.title="Base" \
      sleutel.sandbox.about="Debian with Python 3.12, Node.js, git and the usual command-line tools." \
      sleutel.sandbox.hint="Debian Linux with Python 3.12 (numpy, pandas, matplotlib, scipy, scikit-learn, requests, beautifulsoup4, openpyxl, python-docx, python-pptx, pypdf, pillow and more), Node.js with npm, git, curl, jq, sqlite3, a C/C++ toolchain, ImageMagick, pandoc and poppler-utils."
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]
