-- Auditoría de las altas de personal hechas por recepción: quién creó qué cuenta, con qué rol y cuándo.
-- Nunca guarda contraseñas. Las cuentas no se borran (las bajas son lógicas), así que las claves
-- foráneas impiden borrar a mano un usuario que figura en la auditoría.
CREATE TABLE IF NOT EXISTS auditoria_usuarios (
    id_auditoria INT AUTO_INCREMENT PRIMARY KEY,
    accion VARCHAR(40) NOT NULL,
    id_actor INT NOT NULL,
    id_usuario_afectado INT NOT NULL,
    rol_asignado ENUM('recepcionista', 'medico', 'paciente') NULL,
    creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_auditoria_afectado (id_usuario_afectado),
    INDEX idx_auditoria_actor (id_actor, creado_en),
    CONSTRAINT fk_auditoria_actor FOREIGN KEY (id_actor) REFERENCES usuarios(id_usuario) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_auditoria_afectado FOREIGN KEY (id_usuario_afectado) REFERENCES usuarios(id_usuario) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
