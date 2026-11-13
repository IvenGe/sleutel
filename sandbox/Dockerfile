# The computer the chat model gets: Debian with Python, Node.js and common command-line tools.
# Runs as user "sandbox" (1000) with a read-only system; /workspace, /tmp and the home folder are RAM disks.
FROM python:3.12-slim
ENV DEBIAN_FRONTEND=noninteractive PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      bash coreutils findutils grep sed gawk procps less file tree jq bc \
      curl wget ca-certificates git openssh-client dnsutils iputils-ping netcat-openbsd \
      zip unzip xz-utils bzip2 p7zip-full sqlite3 \
      nodejs npm \
      build-essential pkg-config \
      imagemagick ghostscript poppler-utils pandoc \
      fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/* \
    && pip install numpy pandas matplotlib scipy scikit-learn requests httpx beautifulsoup4 lxml openpyxl xlsxwriter python-docx python-pptx pypdf pillow pyyaml tabulate rich sympy \
    && useradd -m -u 1000 -s /bin/bash sandbox \
    && mkdir -p /workspace && chown sandbox:sandbox /workspace \
    && npm config set prefix /home/sandbox/.npm-global --location=global
ENV PATH=/home/sandbox/.local/bin:/home/sandbox/.npm-global/bin:$PATH
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]
