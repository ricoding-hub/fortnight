# Cómo leer cada banco

Los bancos mexicanos usan el formato de la CONDUSEF: «Tu pago requerido», «Resumen de cargos y abonos», «Nivel de uso», «Compras y cargos diferidos a meses sin intereses» y «Cargos, abonos y compras regulares (no a meses)». Los nombres cambian poco; lo que cambia es **cómo dibujan el MSI**.

| Banco | ¿La compra MSI sale en la lista? | ¿La mensualidad sale en la lista? | «Núm. de pago» | «Saldo pendiente» |
|---|---|---|---|---|
| Santander | No, sólo en la tabla | Sí, con fecha del corte y sin «n/N» | mensualidad actual | **sin** la mensualidad actual |
| BBVA | Sí, a veces con otro monto que el plan | Sí, con prefijo «01 DE 12 …» | mensualidad actual | **sin** la mensualidad actual |
| Plata | Sí, por el monto completo | No | **pagos realizados** (+1) | **con** la mensualidad actual (réstala) |

En todos, «+» sube la deuda y «−» la baja (en el PDF puede ser un guion o el signo menos Unicode «−»).

## Santander (LikeU y otras)

- **El PDF puede venir sólo como imagen**, sin capa de texto: léelo visualmente, página por página. La primera página suele ser publicidad.
- Periodo con espacios («Del 6 - Mar - 2026 al 5 - Abr - 2026»). Corte con año de 2 dígitos («05-abr-26»). Fecha límite con día de la semana sin acento.
- **Renglones:**
  - columnas «Fecha de la operación», «Fecha de cargo», descripción, una columna sin título con el **RFC del comercio** (no lo pegues a la descripción), signo y monto;
  - los abonos van en negritas;
  - «UBER EATS PENDING»: «PENDING» es parte del nombre, no un estado.
- **MSI:**
  - las mensualidades salen como renglones el día del corte, sin contador («MERCADO PAGO», «AMAZON A MESES») → `msi_mensualidad`;
  - dos planes pueden tener el mismo nombre: distínguelos por monto;
  - la compra de un plan nuevo **no** aparece en la lista → sin `linea_compra`;
  - «Núm. de pago 07 DE 12» → `mensualidad_actual` = 7;
  - «Saldo pendiente» ya excluye la mensualidad → `saldo_tras_corte` = saldo pendiente;
  - planes «12 DE 12» con saldo 0: se cobra la última mensualidad; mándalos.
- **Saldo a favor:** «Pago para no generar intereses» sale en $0, pero «Saldo cargos regulares» es negativo. `saldo_total` = «Saldo deudor total».

## BBVA (Oro, Azul, Platinum…)

- **Los intereses y el IVA salen sólo en el resumen, no como renglón.** Agrégalos como renglones `interes` e `iva` con fecha del corte y descripción «Intereses del periodo» / «IVA de intereses». No recalcules el IVA: usa el del resumen.
- **El «Total cargos» impreso puede omitir la penalización** («PENALIZACION POR PAGO TARDIO»). Regístrala igual como `comision`; sólo explica la diferencia en la verificación 3.
- **Sublíneas que no son renglones:**
  - «MXP $999.00 TIPO DE CAMBIO $1.00» (comercio extranjero que cobra en pesos);
  - «IVA :$ 0.00 Interes… Capital:$… Pago excedente…» (debajo de cada pago).
- La tarjeta digital sale como sufijo «; Tarjeta Digital ***NNNN»: es la misma cuenta. Esos renglones van al final, no en orden de fecha.
- Pagos: «BMOVIL.PAGO TDC» → `pago`.
- **Compras a meses:**
  - la compra sale como «… A 12 MSI», a veces por **otro monto** que el «monto original» de la tabla (el banco lo ajustó con bonificaciones o reversos). Igual es `compra_msi` con `linea_compra`;
  - si una bonificación se aplicó al plan, `saldo_tras_corte` es menor que original − mensualidades. Manda los números tal como vienen: el servidor ajusta el plan;
  - los reversos («… 1/2», «… 2/2», un +5/−5 de verificación de PayPal) y las «BONIFICACION …» → `abono`.
- La mensualidad sale como «01 DE 12 …» con fecha de operación igual al corte, aunque la fecha de cargo sea después → `msi_mensualidad`.
- La última página puede ser un CFDI (comprobante fiscal): ignórala.
- Puede quedar una diferencia que el PDF no explica, por ejemplo un plan anterior que se liquidó y ya no se lista. El ajuste del corte la absorbe: dilo al usuario.

## Plata

- **Tarjetas adicionales:** secciones «Tarjeta adicional [NNNN]». Son la misma cuenta. Una sección puede continuar en la página siguiente **sin encabezado**: sigue leyendo.
- Columnas: operación, cargo, descripción, signo, monto, moneda, tipo de cambio, signo, **monto en MXN**. En USD usa el monto en MXN y anota la moneda en la descripción.
- El signo es el menos Unicode «−».
- **Movimientos:**
  - «Pago por transferencia SPEI» → `pago`;
  - «Transferencia entre cuentas propias» es un **cargo** (sacaste dinero de la línea de crédito a otra cuenta tuya) → `transferencia_propia`. La propuesta pedirá a qué cuenta llegó;
  - «Bonificación» → `abono`. **Dos renglones idénticos el mismo día son reales**: mándalos los dos;
  - «Suscripción Plata+ con IVA» es una sola línea con la comisión y el IVA juntos → `comision`. No agregues un IVA aparte.
- **MSI:**
  - las mensualidades **no** salen como renglón;
  - la compra nueva sí sale, por el monto completo, y su fecha puede diferir ±1 día de la tabla → `compra_msi` con `linea_compra`;
  - «Núm. de pago 2 de 3» son **pagos realizados** → `mensualidad_actual` = 3; «0 de 3» → 1;
  - «Saldo pendiente» **incluye** la mensualidad del corte → `saldo_tras_corte` = saldo pendiente − mensualidad.
- El corte se mueve de un mes a otro y la fecha límite puede llegar más de 30 días después, incluso en el año siguiente. Si la propuesta sugiere días de gracia, explícalo.
- La nota del PDF que dice «saldo deudor total = pago para no generar intereses + saldo a meses» no cuadra literal. Usa la verificación 1 de SKILL.md.
- La última página puede ser el CFDI de la suscripción: no lo importes otra vez.

## Otros (Nu, Klar, Mercado Pago, cuentas de débito)

- Débito:
  - `saldo_total` = saldo final del periodo;
  - depósitos y nómina → `deposito`;
  - retiros y compras → `cargo` o `compra`;
  - pago a una tarjeta → `pago`;
  - traspaso a otra cuenta tuya → `transferencia_propia`;
  - rendimientos → `interes`.
- Si el estado sólo trae fecha de operación, manda sólo `fecha`.
- Cajitas o apartados dentro de la misma app: pregunta si en Fortnight son una cuenta aparte.
