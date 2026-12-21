# Backup do FarmaCC

Todo dia às 12:30 um computador da clínica copia o banco inteiro para um arquivo cifrado. Se o PC estiver desligado nessa hora, roda quando ele ligar e alguém entrar no Windows.

## Configurar (uma vez, uns 5 minutos)

Use um computador que fique ligado nos dias de trabalho, com Node 22 ou mais novo e esta pasta do projeto.

1. No [Console do Firebase](https://console.firebase.google.com), projeto **farmacia-cc**: Configurações do projeto → Contas de serviço → **Gerar nova chave privada**
2. Na pasta do projeto, rode:

   ```
   npm install
   npm run backup:configurar
   ```

3. Siga as perguntas: indicar a chave, **anotar a senha em papel** e escolher a pasta da segunda cópia
4. Apague a chave da pasta Downloads

Ele faz o primeiro backup na hora e só agenda se der certo. Uma janela preta pode aparecer por alguns segundos todo dia: é o backup.

## Saber se está funcionando

- **Configurações → Backup automático** mostra o último backup
- ADMIN e RT veem um aviso no painel após 3 dias sem backup, ou se movimentações ou auditoria sumirem do banco
- O histórico fica em `FarmaCC-Backup\backup.log`, na pasta do usuário do Windows

## Testar um arquivo (faça todo mês)

Não altera nada. Confere o arquivo e compara com o banco de hoje:

```
npm run backup:restaurar -- "C:\Users\SEU_USUARIO\FarmaCC-Backup\backups\ARQUIVO.fccb"
```

## Restaurar

Troca o banco inteiro pelo do backup. O que foi lançado depois dele sai do sistema, então avise a equipe para não usar o FarmaCC durante o processo.

```
npm run backup:restaurar -- "CAMINHO\ARQUIVO.fccb" --restaurar
```

Antes de trocar, ele salva o estado atual em `FarmaCC-Backup\backups-antes-de-restaurar`. Se parar no meio, rode o mesmo comando de novo.

As senhas de login não entram no backup. Se uma conta precisar ser recriada, a pessoa usa "Esqueci a senha".

**Em outro computador:** rode antes `npm install` e coloque uma chave nova do Firebase em `FarmaCC-Backup\chave-firebase.json`. A senha anotada será pedida.

## O que é guardado

- O último de cada um dos 30 dias mais recentes com backup
- O primeiro de cada mês, por 5 anos

## Segurança

- A pasta `FarmaCC-Backup` tem a chave e a senha. Não copie a pasta inteira para lugar nenhum. Para a segunda cópia vão só os arquivos `.fccb`
- Perdeu o computador ou desconfia da chave? No Google Cloud Console (IAM → Contas de serviço → Chaves), apague a antiga e gere outra
- Sem a senha, ninguém abre os arquivos, nem o desenvolvedor

## Se aparecer "Registros sumiram do banco"

Os backups antigos param de ser apagados até isso ser resolvido. Descubra o motivo antes de tudo. Se a queda foi intencional (por exemplo, você limpou dados de teste), rode `npm run backup -- --zerar-alerta`.

## Desligar

No Agendador de Tarefas do Windows, exclua **FarmaCC Backup**.
