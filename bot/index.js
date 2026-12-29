// PULSE TOWN Discord bot starter (Node.js + discord.js v14)
// Install: npm install discord.js dotenv
// Run: node index.js
require("dotenv").config();
const {Client,GatewayIntentBits,ActivityType,REST,Routes,SlashCommandBuilder}=require("discord.js");
const client=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers]});
const commands=[
 new SlashCommandBuilder().setName("pulse-status").setDescription("ตรวจสอบสถานะบอท PULSE TOWN"),
 new SlashCommandBuilder().setName("pulse-help").setDescription("แสดงช่องทางเว็บไซต์ PULSE TOWN")
].map(c=>c.toJSON());
client.once("ready",async()=>{
 console.log(`PULSE TOWN bot ready: ${client.user.tag}`);
 client.user.setPresence({activities:[{name:"PULSE TOWN Community",type:ActivityType.Watching}],status:"online"});
 try{const rest=new REST({version:"10"}).setToken(process.env.DISCORD_BOT_TOKEN);await rest.put(Routes.applicationGuildCommands(client.user.id,process.env.DISCORD_GUILD_ID),{body:commands});console.log("Slash commands registered");}catch(e){console.error("Command registration failed",e)}
});
client.on("interactionCreate",async interaction=>{
 if(!interaction.isChatInputCommand())return;
 if(interaction.commandName==="pulse-status")await interaction.reply({content:"🟢 PULSE TOWN Bot is online.",ephemeral:true});
 if(interaction.commandName==="pulse-help")await interaction.reply({content:`เว็บไซต์ PULSE TOWN: ${process.env.WEBSITE_URL||"กรุณาตั้งค่า WEBSITE_URL"}`,ephemeral:true});
});
client.login(process.env.DISCORD_BOT_TOKEN);
