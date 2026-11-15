-- Indicaciones para el paciente: texto que el médico deja al atender un turno (medicación, cuidados,
-- controles) y que el paciente lee en «Mis turnos» cuando el turno está atendido.
-- Es una columna aparte de notas_medicas, que siguen siendo privadas del médico. No modifica datos.
ALTER TABLE turnos ADD COLUMN IF NOT EXISTS indicaciones_paciente TEXT NULL AFTER notas_medicas;
