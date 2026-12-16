"""Runtime settings, read from environment variables.

Every Kafka resource is named with the team prefix, as the hackathon's
shared cluster ACLs require (for example ``motion-forge.telemetry.raw``).
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Topics:
    prefix: str

    @property
    def raw(self) -> str:
        return f"{self.prefix}.telemetry.raw"

    @property
    def clean(self) -> str:
        return f"{self.prefix}.telemetry.clean"

    @property
    def events(self) -> str:
        return f"{self.prefix}.driver.events"

    @property
    def scores(self) -> str:
        return f"{self.prefix}.driver.scores"

    @property
    def alerts(self) -> str:
        return f"{self.prefix}.driver.alerts"

    def all(self) -> list[str]:
        return [self.raw, self.clean, self.events, self.scores, self.alerts]


@dataclass(frozen=True)
class Settings:
    bootstrap_servers: str = field(default_factory=lambda: _env("KAFKA_BOOTSTRAP_SERVERS", "localhost:19092"))
    security_protocol: str = field(default_factory=lambda: _env("KAFKA_SECURITY_PROTOCOL", "PLAINTEXT"))
    sasl_mechanism: str = field(default_factory=lambda: _env("KAFKA_SASL_MECHANISM"))
    sasl_username: str = field(default_factory=lambda: _env("KAFKA_SASL_USERNAME"))
    sasl_password: str = field(default_factory=lambda: _env("KAFKA_SASL_PASSWORD"))
    topic_prefix: str = field(default_factory=lambda: _env("TOPIC_PREFIX", "motion-forge"))
    sim_vehicles: int = field(default_factory=lambda: int(_env("SIM_VEHICLES", "12")))
    sim_hz: float = field(default_factory=lambda: float(_env("SIM_HZ", "5")))
    sim_seed: int = field(default_factory=lambda: int(_env("SIM_SEED", "7")))
    alert_webhook_url: str = field(default_factory=lambda: _env("ALERT_WEBHOOK_URL"))

    @property
    def topics(self) -> Topics:
        return Topics(self.topic_prefix)

    def kafka_config(self) -> dict[str, str]:
        """librdkafka config. SASL settings are only added when provided."""
        cfg = {
            "bootstrap.servers": self.bootstrap_servers,
            "security.protocol": self.security_protocol,
            # Survive brief broker outages on a shared cluster.
            "reconnect.backoff.ms": "500",
            "reconnect.backoff.max.ms": "10000",
        }
        if self.sasl_mechanism:
            cfg["sasl.mechanism"] = self.sasl_mechanism
            cfg["sasl.username"] = self.sasl_username
            cfg["sasl.password"] = self.sasl_password
        return cfg


settings = Settings()
