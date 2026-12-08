# IoT ShieldAI verification sandbox: compilers, sanitizers and static analysers.
# Run by the API with: --network none --memory --cpus --pids-limit --cap-drop ALL --read-only rootfs
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      gcc g++ clang clang-tidy cppcheck flawfinder binutils make libc6-dev \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /work
CMD ["bash"]
