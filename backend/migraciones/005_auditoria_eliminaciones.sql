-- Eliminación definitiva de cuentas de médicos (dadas de baja y sin turnos): la auditoría tiene que
-- sobrevivir al borrado. La cuenta afectada pasa a ser opcional (queda NULL cuando se elimina) y se
-- guarda una copia de su nombre, DNI y correo en el momento de la acción. Nunca guarda contraseñas.
-- Cada sentencia se puede repetir: la clave foránea se quita y se vuelve a crear con ON DELETE SET NULL.
ALTER TABLE auditoria_usuarios DROP FOREIGN KEY IF EXISTS fk_auditoria_afectado;

ALTER TABLE auditoria_usuarios MODIFY COLUMN id_usuario_afectado INT NULL;

ALTER TABLE auditoria_usuarios
    ADD CONSTRAINT fk_auditoria_afectado FOREIGN KEY IF NOT EXISTS (id_usuario_afectado)
        REFERENCES usuarios(id_usuario) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE auditoria_usuarios
    ADD COLUMN IF NOT EXISTS afectado_nombre VARCHAR(161) NULL AFTER rol_asignado,
    ADD COLUMN IF NOT EXISTS afectado_dni VARCHAR(20) NULL AFTER afectado_nombre,
    ADD COLUMN IF NOT EXISTS afectado_email VARCHAR(120) NULL AFTER afectado_dni;
