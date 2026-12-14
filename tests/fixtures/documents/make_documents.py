"""
Synthetic investment statements and pay stubs for the tests. Every name, number and amount is
made up. Run from the repo root:  python3 tests/fixtures/documents/make_documents.py
Needs reportlab (pip install reportlab).
"""
import os
from reportlab.lib.pagesizes import letter, A4
from reportlab.pdfgen import canvas

HERE = os.path.dirname(os.path.abspath(__file__))


def make(name, rows, size=letter):
    """rows: list of lines; each line is a list of (x, text). Lines go down the page."""
    c = canvas.Canvas(os.path.join(HERE, name), pagesize=size)
    c.setCreator('anonymous'); c.setAuthor('anonymous'); c.setTitle('untitled')
    c.setFont('Helvetica', 9)
    y = size[1] - 50
    for row in rows:
        if row is None:
            y -= 10
            continue
        for x, text in row:
            c.drawString(x, y, text)
        y -= 14
    c.save()


# ---------------------------------------------------------------- US brokerage (quarterly)
make('us_brokerage.pdf', [
    [(40, 'NORTHWIND BROKERAGE SERVICES')],
    [(40, 'Individual Brokerage Account'), (300, 'Account Number: XXXX-4821')],
    [(40, 'Statement Period: October 1, 2026 - December 31, 2026')],
    None,
    [(40, 'Account Summary'), (300, 'This Period'), (420, 'Year to Date')],
    [(40, 'Beginning Account Value'), (300, '$24,310.55'), (420, '$20,000.00')],
    [(40, 'Contributions'), (300, '1,500.00'), (420, '6,000.00')],
    [(40, 'Withdrawals'), (300, '0.00'), (420, '0.00')],
    [(40, 'Dividends'), (300, '182.40'), (420, '610.25')],
    [(40, 'Fees'), (300, '12.50'), (420, '50.00')],
    [(40, 'Change in Market Value'), (300, '1,045.12'), (420, '465.32')],
    [(40, 'Ending Account Value'), (300, '$27,025.57'), (420, '$27,025.57')],
    None,
    [(40, 'Holdings')],
    [(40, 'Description'), (230, 'Symbol'), (290, 'Quantity'), (350, 'Price'), (410, 'Market Value'), (490, 'Cost Basis')],
    [(40, 'VANGUARD TOTAL STOCK MARKET ETF'), (230, 'VTI'), (290, '40.000'), (350, '285.10'), (410, '11,404.00'), (490, '9,800.00')],
    [(40, 'ISHARES CORE S&P 500 ETF'), (230, 'IVV'), (290, '15.000'), (350, '620.40'), (410, '9,306.00'), (490, '8,450.00')],
    [(40, 'VANGUARD TOTAL BOND MARKET ETF'), (230, 'BND'), (290, '70.000'), (350, '73.60'), (410, '5,152.00'), (490, '5,300.00')],
    [(40, 'Cash & Cash Equivalents'), (410, '1,163.57')],
    [(40, 'Total Holdings'), (410, '27,025.57')],
    None,
    [(40, 'Account Activity')],
    [(40, '10/15/2026'), (110, 'Contribution'), (410, '500.00')],
    [(40, '11/15/2026'), (110, 'Contribution'), (410, '500.00')],
    [(40, '12/15/2026'), (110, 'Contribution'), (410, '500.00')],
    [(40, '12/20/2026'), (110, 'Dividend VTI'), (410, '182.40')],
    [(40, '12/31/2026'), (110, 'Advisory fee'), (410, '-12.50')],
])

# ---------------------------------------------------------------- US 401(k)
make('us_401k.pdf', [
    [(40, 'SAMPLE MANUFACTURING 401(K) SAVINGS PLAN')],
    [(40, 'Retirement Plan Statement'), (300, 'Participant ID: ***7710')],
    [(40, 'Statement Period: 07/01/2026 to 12/31/2026')],
    None,
    [(40, 'Your Account Summary')],
    [(40, 'Beginning Balance'), (300, '$48,200.00')],
    [(40, 'Employee Contributions'), (300, '1,250.00')],
    [(40, 'Employer Contributions'), (300, '625.00')],
    [(40, 'Investment Gain/Loss'), (300, '-830.40')],
    [(40, 'Ending Balance'), (300, '$49,244.60')],
    [(40, 'Vested Balance'), (300, '$47,100.00')],
    None,
    [(40, 'Your Investments')],
    [(40, 'Investment'), (250, 'Units'), (320, 'Unit Price'), (410, 'Balance')],
    [(40, 'Target Date 2055 Fund'), (250, '812.4400'), (320, '48.10'), (410, '39,078.36')],
    [(40, 'Stable Value Fund'), (410, '10,166.24')],
    [(40, 'Total'), (410, '49,244.60')],
])

# ---------------------------------------------------------------- Spain: funds (quarterly)
make('es_fondos.pdf', [
    [(40, 'BANCO EJEMPLO S.A.')],
    [(40, 'EXTRACTO DE POSICIÓN GLOBAL DE FONDOS DE INVERSIÓN')],
    [(40, 'Contrato: ****7315'), (300, 'Titular: CLIENTE DE PRUEBA')],
    [(40, 'Periodo: del 01/10/2026 al 31/12/2026')],
    None,
    [(40, 'Resumen del periodo')],
    [(40, 'Valor inicial de la cartera'), (330, '18.540,20 €')],
    [(40, 'Aportaciones del periodo'), (330, '1.200,00 €')],
    [(40, 'Reembolsos'), (330, '0,00 €')],
    [(40, 'Dividendos'), (330, '45,30 €')],
    [(40, 'Comisiones de gestión'), (330, '22,15 €')],
    [(40, 'Rentabilidad del periodo'), (330, '512,40 €')],
    [(40, 'Valor final de la cartera'), (330, '20.275,75 €')],
    None,
    [(40, 'Posiciones')],
    [(40, 'Fondo'), (200, 'ISIN'), (300, 'Participaciones'), (380, 'Valor liquidativo'), (470, 'Valor de mercado')],
    [(40, 'Fondo Indexado Global'), (200, 'IE00B03HCZ61'), (300, '512,3410'), (380, '25,40'), (470, '13.013,46')],
    [(40, 'Fondo Renta Fija Europa'), (200, 'LU0996177134'), (300, '60,0000'), (380, '110,25'), (470, '6.615,00')],
    [(40, 'Liquidez'), (470, '647,29')],
    [(40, 'Total cartera'), (470, '20.275,75')],
], size=A4)

# ---------------------------------------------------------------- Mexico: AFORE
make('mx_afore.pdf', [
    [(40, 'AFORE EJEMPLO')],
    [(40, 'ESTADO DE CUENTA DE TU AFORE'), (300, 'Cuenta individual: ******9034')],
    [(40, 'Periodo: del 01/09/2026 al 31/12/2026')],
    None,
    [(40, 'Resumen de tu cuenta')],
    [(40, 'Saldo anterior'), (330, '$185,400.00')],
    [(40, 'Aportaciones'), (330, '$9,600.00')],
    [(40, 'Retiros'), (330, '$0.00')],
    [(40, 'Comisiones'), (330, '$1,050.30')],
    [(40, 'Rendimientos del periodo'), (330, '$4,320.75')],
    [(40, 'Saldo final'), (330, '$198,270.45')],
    None,
    [(40, 'Saldo por subcuenta')],
    [(40, 'Retiro, Cesantía en Edad Avanzada y Vejez'), (330, '$150,210.45')],
    [(40, 'Vivienda'), (330, '$40,060.00')],
    [(40, 'Ahorro Voluntario'), (330, '$8,000.00')],
    [(40, 'Total'), (330, '$198,270.45')],
])

# ---------------------------------------------------------------- US weekly pay stub
make('us_paystub.pdf', [
    [(40, 'NORTHWIND TRADING CO.')],
    [(40, 'Earnings Statement')],
    [(40, 'Employee: Jordan Sample'), (300, 'Employee ID: 1042')],
    [(40, 'Pay Period: 11/23/2026 - 11/29/2026'), (300, 'Pay Date: 12/04/2026')],
    [(40, 'Pay Frequency: Weekly')],
    None,
    [(40, 'Earnings'), (180, 'Rate'), (240, 'Hours'), (320, 'Current'), (420, 'YTD')],
    [(40, 'Regular'), (180, '25.00'), (240, '40.00'), (320, '1,000.00'), (420, '47,000.00')],
    [(40, 'Overtime'), (180, '37.50'), (240, '4.00'), (320, '150.00'), (420, '2,150.00')],
    [(40, 'Gross Pay'), (320, '1,150.00'), (420, '49,150.00')],
    None,
    [(40, 'Taxes')],
    [(40, 'Federal Income Tax'), (320, '98.40'), (420, '4,620.00')],
    [(40, 'Social Security'), (320, '71.30'), (420, '3,047.30')],
    [(40, 'Medicare'), (320, '16.68'), (420, '712.68')],
    [(40, 'CA State Income Tax'), (320, '38.20'), (420, '1,780.00')],
    [(40, 'CA SDI'), (320, '13.80'), (420, '589.80')],
    None,
    [(40, 'Deductions')],
    [(40, '401(k)'), (320, '57.50'), (420, '2,457.50')],
    [(40, 'Medical Insurance'), (320, '42.00'), (420, '1,974.00')],
    [(40, 'Total Deductions'), (320, '337.88'), (420, '15,181.28')],
    [(40, 'Net Pay'), (320, '812.12'), (420, '33,968.72')],
])

# ---------------------------------------------------------------- Spain: monthly nómina
make('es_nomina.pdf', [
    [(40, 'EMPRESA: COMERCIAL EJEMPLO S.L.'), (330, 'CIF: B12345678')],
    [(40, 'TRABAJADOR: PERSONA DE PRUEBA'), (330, 'Nº AFILIACIÓN: 28/12345678/90')],
    [(40, 'Categoría profesional: Técnico'), (330, 'Grupo de cotización: 2')],
    [(40, 'PERIODO DE LIQUIDACIÓN: del 01/11/2026 al 30/11/2026'), (380, 'Total días: 30')],
    [(40, 'Fecha de pago: 30/11/2026')],
    None,
    [(40, 'I. DEVENGOS'), (380, 'IMPORTE')],
    [(40, 'Salario base'), (380, '2.100,00')],
    [(40, 'Complemento de puesto'), (380, '300,00')],
    [(40, 'Prorrata pagas extra'), (380, '400,00')],
    [(40, 'A. TOTAL DEVENGADO'), (380, '2.800,00')],
    None,
    [(40, 'II. DEDUCCIONES')],
    [(40, 'Contingencias comunes'), (220, '4,70 %'), (290, '2.800,00'), (380, '131,60')],
    [(40, 'Desempleo'), (220, '1,55 %'), (290, '2.800,00'), (380, '43,40')],
    [(40, 'Formación profesional'), (220, '0,10 %'), (290, '2.800,00'), (380, '2,80')],
    [(40, 'MEI'), (220, '0,13 %'), (290, '2.800,00'), (380, '3,64')],
    [(40, 'Retención IRPF'), (220, '14,00 %'), (290, '2.800,00'), (380, '392,00')],
    [(40, 'Anticipos'), (380, '100,00')],
    [(40, 'B. TOTAL A DEDUCIR'), (380, '673,44')],
    [(40, 'LÍQUIDO TOTAL A PERCIBIR (A-B)'), (380, '2.126,56 €')],
    None,
    [(40, 'DETERMINACIÓN DE LAS BASES DE COTIZACIÓN A LA SEGURIDAD SOCIAL Y APORTACIÓN DE LA EMPRESA')],
    [(40, 'Contingencias comunes'), (220, '2.800,00'), (290, '23,60 %'), (380, '660,80')],
    [(40, 'Desempleo'), (220, '2.800,00'), (290, '5,50 %'), (380, '154,00')],
], size=A4)

# ---------------------------------------------------------------- Mexico: biweekly (quincenal) recibo de nómina
make('mx_recibo.pdf', [
    [(40, 'RECIBO DE NÓMINA')],
    [(40, 'COMERCIALIZADORA EJEMPLO SA DE CV'), (330, 'RFC: CEJ010101AB1')],
    [(40, 'Nombre del empleado: PERSONA DE PRUEBA'), (330, 'NSS: 12345678901')],
    [(40, 'Periodicidad de pago: Quincenal'), (330, 'Días pagados: 15')],
    [(40, 'Periodo: del 16/11/2026 al 30/11/2026'), (330, 'Fecha de pago: 30/11/2026')],
    None,
    [(40, 'Percepciones'), (330, 'Deducciones')],
    [(40, 'Sueldo'), (220, '9,000.00'), (330, 'ISR'), (480, '1,021.40')],
    [(40, 'Premio de puntualidad'), (220, '900.00'), (330, 'IMSS'), (480, '235.15')],
    [(40, 'Vales de despensa'), (220, '600.00'), (330, 'INFONAVIT'), (480, '410.00')],
    [(40, 'Total de percepciones'), (220, '10,500.00'), (330, 'Total de deducciones'), (480, '1,666.55')],
    None,
    [(40, 'Neto a pagar'), (220, '$8,833.45')],
])
# ---------------------------------------------------------------- US self-directed account: "Portfolio Value" in Prior/This Month columns
make('us_portfolio.pdf', [
    [(40, 'SAMPLE BANK SELF-DIRECTED INVESTING')],
    [(40, 'Account Statement'), (300, 'Account: XXX-X1357')],
    [(40, 'November 1, 2026 - November 30, 2026')],
    None,
    [(40, 'Portfolio Summary'), (300, 'Prior Month'), (420, 'This Month')],
    [(40, 'Portfolio Value'), (300, '$10,250.00'), (420, '$10,812.40')],
    [(40, 'Deposits'), (300, '200.00'), (420, '300.00')],
    [(40, 'Dividends'), (300, '0.00'), (420, '14.20')],
    None,
    [(40, 'Equities')],
    [(40, 'Description'), (230, 'Quantity'), (300, 'Price'), (380, 'Value'), (460, 'Cost')],
    [(40, 'SAMPLE TECH CORP SMPL'), (230, '10'), (300, '412.50'), (380, '4,125.00'), (460, '3,900.00')],
    [(40, 'Total Equities'), (380, '4,125.00')],
    [(40, 'Exchange Traded Funds')],
    [(40, 'Description'), (230, 'Quantity'), (300, 'Price'), (380, 'Value'), (460, 'Cost')],
    [(40, 'WORLD STOCK INDEX ETF WSIX'), (230, '50'), (300, '120.00'), (380, '6,000.00'), (460, '5,500.00')],
    [(40, 'Total Exchange Traded Funds'), (380, '6,000.00')],
    [(40, 'Cash & Sweep Funds')],
    [(40, 'Sweep Deposit Account'), (380, '687.40')],
    [(40, 'Total Cash & Sweep Funds'), (380, '687.40')],
    [(40, 'Total Portfolio Value'), (380, '10,812.40')],
])
# ---------------------------------------------------------------- Few investment words; "Portfolio Value" label with its amounts on the next line
make('us_selfdirected.pdf', [
    [(40, 'SAMPLE BANK SELF-DIRECTED INVESTING')],
    [(40, 'Account Statement'), (300, 'Account: XXX-X2468')],
    [(40, 'Statement Period 11/01/2026 to 11/30/2026')],
    None,
    [(40, 'Portfolio Value')],
    [(300, '$20,100.00'), (420, '$21,040.55')],
    None,
    [(40, 'Account Activity')],
    [(40, 'Beginning Cash Balance'), (420, '500.00')],
    [(40, '11/05/2026'), (110, 'Deposit'), (420, '1,000.00')],
    [(40, '11/12/2026'), (110, 'Buy'), (420, '-800.00')],
    [(40, 'Ending Cash Balance'), (420, '700.00')],
    None,
    [(40, 'Securities offered through Sample Securities LLC, member FINRA and SIPC.')],
])
print('ok')
